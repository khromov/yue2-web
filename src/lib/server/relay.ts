// The site's end of the tunnel (src/lib/remote/tunnel.ts): the cloud backend connects here, and
// the visitors' API requests (/api/*) go to it and its answers come back, as they are. The site
// keeps no job of its own: the queue, the proof of work and the limits are the backend's. It
// adds who is asking (the visitor's address, which only it sees) and whether a backend is there
// at all (status(), for the page's Cloud switch).
//
// Plain Request in, Response out, no SvelteKit: the routes (src/routes/api, src/routes/tunnel)
// call it, and so do the backend's end-to-end tests (backend/test/server.test.ts).

import { createHash, timingSafeEqual } from 'node:crypto';
import type { ApiError, ApiErrorCode } from '../remote/protocol';
import {
	FORWARDED_HEADERS,
	PING_MS,
	SILENCE_MS,
	TUNNEL_HEADER,
	TUNNEL_PROTOCOL,
	type TunnelDown,
	type TunnelFrame
} from '../remote/tunnel';

export interface RelayOptions {
	/** BACKEND_TOKEN: the key a backend connects with. null: no backend may connect. */
	token: string | null;
	/** The commit the site was built from, told to the backend (it updates itself to it). */
	commit: string;
	/** How long a visitor's request waits for the backend's answer to begin. */
	answerTimeoutMs?: number;
	/** The backend's silence after which it is taken for gone. */
	silenceMs?: number;
	/** How often the site pings the backend and the pages watching status(). */
	pingMs?: number;
	log?: (message: string) => void;
}

/** A visitor's request body, at most (the backend takes 1 MB too). */
const MAX_BODY = 1 << 20;
/** A frames POST, at most: a few seconds of progress events. */
const MAX_FRAMES_BODY = 4 << 20;
/** Visitors' requests waiting for the backend, or streams open, at once. */
const MAX_PENDING = 1000;
const NULL_BODY = new Set([101, 204, 205, 304]);
const SSE_HEADERS = {
	'Content-Type': 'text/event-stream',
	'Cache-Control': 'no-cache, no-transform',
	'X-Accel-Buffering': 'no'
};

const enc = new TextEncoder();
const digest = (s: string) => createHash('sha256').update(s).digest();

function fail(status: number, code: ApiErrorCode, error: string): Response {
	return Response.json({ error, code } satisfies ApiError, {
		status,
		headers: { 'Cache-Control': 'no-store' }
	});
}

const offline = () => fail(503, 'offline', 'The cloud is offline right now.');

/** A body read as text, or null when it is longer than `max` bytes. */
async function readCapped(req: Request, max: number): Promise<string | null> {
	const declared = Number(req.headers.get('content-length'));
	if (declared > max) return null;
	if (!req.body) return '';
	const reader = req.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			void reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		all.set(c, at);
		at += c.byteLength;
	}
	return new TextDecoder().decode(all);
}

/** A visitor's request waiting for its answer, then (an event stream) streaming it. */
interface Pending {
	resolve(res: Response): void;
	/** The open event stream, after its `open` frame. */
	stream: ReadableStreamDefaultController<Uint8Array> | null;
	timer: ReturnType<typeof setTimeout>;
}

/** One connection of the backend. */
class Session {
	readonly id = crypto.randomUUID();
	lastHeard = Date.now();
	readonly pending = new Map<string, Pending>();
	ended = false;

	constructor(
		/** Writes a message to the backend's event stream. */
		readonly send: (msg: TunnelDown) => void,
		/** Closes the backend's event stream. */
		readonly close: () => void
	) {}
}

export class Relay {
	private session: Session | null = null;
	private watchers = new Set<(online: boolean) => void>();
	private readonly answerTimeoutMs: number;
	private readonly silenceMs: number;
	private readonly pingMs: number;
	private readonly log: (message: string) => void;
	private readonly token: Buffer | null;

	constructor(private opts: RelayOptions) {
		this.answerTimeoutMs = opts.answerTimeoutMs ?? 30_000;
		this.silenceMs = opts.silenceMs ?? SILENCE_MS;
		this.pingMs = opts.pingMs ?? PING_MS;
		this.log = opts.log ?? ((m) => console.log(m));
		this.token = opts.token ? digest(opts.token) : null;
	}

	/** A backend is connected. */
	get online(): boolean {
		return this.session !== null;
	}

	private authorized(req: Request): boolean {
		const auth = req.headers.get('authorization') ?? '';
		if (!this.token || !auth.startsWith('Bearer ')) return false;
		// compared as hashes: equal lengths, and nothing learnt from how long the comparison took
		return timingSafeEqual(digest(auth.slice(7)), this.token);
	}

	/** The connection a POST of the backend belongs to, if it is still the current one. */
	private current(req: Request): Session | null {
		const id = req.headers.get(TUNNEL_HEADER.session);
		const s = this.session;
		if (!s || s.id !== id) return null;
		s.lastHeard = Date.now();
		return s;
	}

	private notify() {
		for (const f of this.watchers) f(this.online);
	}

	/** End a connection: every request still waiting fails, every open stream closes. */
	private end(s: Session, why: string) {
		if (s.ended) return;
		s.ended = true;
		if (this.session === s) this.session = null;
		for (const [id, p] of s.pending) {
			clearTimeout(p.timer);
			if (p.stream) {
				try {
					p.stream.close();
				} catch {
					/* the visitor closed it */
				}
			} else p.resolve(offline());
			s.pending.delete(id);
		}
		s.close();
		this.log(`cloud: backend disconnected (${why})`);
		if (!this.session) this.notify();
	}

	/** Forget request `id` of `s` (its visitor left, or it timed out), and tell the backend. */
	private drop(s: Session, id: string) {
		const p = s.pending.get(id);
		if (!p) return;
		clearTimeout(p.timer);
		s.pending.delete(id);
		if (!s.ended) s.send({ type: 'abort', id });
	}

	// ------------------------------------------------------------------------------- backend

	/** GET /tunnel: a backend connects. */
	connect(req: Request): Response {
		if (!this.authorized(req)) return new Response('Unauthorized', { status: 401 });
		const protocol = Number(req.headers.get(TUNNEL_HEADER.protocol));
		if (protocol !== TUNNEL_PROTOCOL)
			this.log(
				`cloud: the backend speaks tunnel protocol ${protocol}, this site ${TUNNEL_PROTOCOL}`
			);
		let controller!: ReadableStreamDefaultController<Uint8Array>;
		let open = true;
		const write = (text: string) => {
			if (!open) return;
			try {
				controller.enqueue(enc.encode(text));
			} catch {
				this.end(session, 'its stream closed');
			}
		};
		const timer = setInterval(() => {
			if (Date.now() - session.lastHeard > this.silenceMs) this.end(session, 'silent');
			else write(': ping\n\n');
		}, this.pingMs);
		const session = new Session(
			(msg) => write(`data: ${JSON.stringify(msg)}\n\n`),
			() => {
				open = false;
				clearInterval(timer);
				try {
					controller.close();
				} catch {
					/* already closed */
				}
			}
		);
		const stream = new ReadableStream<Uint8Array>({
			start: (c) => {
				controller = c;
			},
			cancel: () => this.end(session, 'it closed the connection')
		});
		req.signal.addEventListener('abort', () => this.end(session, 'it closed the connection'), {
			once: true
		});
		// the newest connection wins: a backend connecting again replaces its own dead one (the
		// pages watching status() see it stay online)
		const old = this.session;
		this.session = session;
		if (old) {
			old.send({ type: 'bye', reason: 'replaced' });
			this.end(old, 'replaced by a new connection');
		}
		session.send({
			type: 'hello',
			session: session.id,
			commit: this.opts.commit,
			protocol: TUNNEL_PROTOCOL
		});
		const theirs = req.headers.get(TUNNEL_HEADER.commit) || 'unknown';
		this.log(
			`cloud: backend connected (backend ${theirs.slice(0, 12)}, site ${this.opts.commit.slice(0, 12) || 'unknown'})`
		);
		this.notify();
		return new Response(stream, { headers: SSE_HEADERS });
	}

	/** POST /tunnel: frames of the event streams the backend answers with; [] is a heartbeat. */
	async frames(req: Request): Promise<Response> {
		if (!this.authorized(req)) return new Response('Unauthorized', { status: 401 });
		const s = this.current(req);
		if (!s) return new Response('No such connection', { status: 409 });
		const text = await readCapped(req, MAX_FRAMES_BODY);
		let frames: TunnelFrame[];
		try {
			frames = JSON.parse(text ?? '') as TunnelFrame[];
			if (!Array.isArray(frames)) throw new TypeError('not a list');
		} catch {
			return new Response('Bad frames', { status: 400 });
		}
		for (const f of frames) {
			const p = s.pending.get(f.id);
			if (!p) continue; // its visitor has gone
			if (f.type === 'open' && !p.stream) {
				clearTimeout(p.timer);
				const stream = new ReadableStream<Uint8Array>({
					start: (c) => {
						p.stream = c;
					},
					cancel: () => this.drop(s, f.id)
				});
				p.resolve(new Response(stream, { headers: SSE_HEADERS }));
			} else if (f.type === 'data' && p.stream) {
				try {
					p.stream.enqueue(enc.encode(f.data));
				} catch {
					this.drop(s, f.id);
				}
			} else if (f.type === 'end') {
				clearTimeout(p.timer);
				s.pending.delete(f.id);
				if (p.stream) {
					try {
						p.stream.close();
					} catch {
						/* the visitor closed it */
					}
				} else p.resolve(fail(502, 'offline', 'The cloud sent no answer.'));
			}
		}
		return new Response(null, { status: 204 });
	}

	/** POST /tunnel/:id: the whole answer to request `id`, streamed on to its visitor. */
	async answer(req: Request, id: string): Promise<Response> {
		if (!this.authorized(req)) return new Response('Unauthorized', { status: 401 });
		const s = this.current(req);
		if (!s) return new Response('No such connection', { status: 409 });
		const p = s.pending.get(id);
		const status = Number(req.headers.get(TUNNEL_HEADER.status));
		if (!p || p.stream || !Number.isInteger(status) || status < 200 || status > 599) {
			await req.body?.cancel().catch(() => {});
			return new Response(p ? 'Bad answer' : 'Gone', { status: p ? 400 : 410 });
		}
		clearTimeout(p.timer);
		s.pending.delete(id);
		const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
		const type = req.headers.get(TUNNEL_HEADER.type);
		if (type) headers['Content-Type'] = type;
		const length = req.headers.get('content-length');
		if (length) headers['Content-Length'] = length;
		if (NULL_BODY.has(status) || !req.body) {
			await req.body?.cancel().catch(() => {});
			p.resolve(new Response(null, { status, headers }));
			return new Response(null, { status: 204 });
		}
		// the body passes through as it arrives; this request ends once it has (or the visitor left)
		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
		p.resolve(new Response(readable, { status, headers }));
		try {
			await req.body.pipeTo(writable);
		} catch {
			return new Response('Gone', { status: 410 });
		}
		return new Response(null, { status: 204 });
	}

	// ------------------------------------------------------------------------------- visitors

	/**
	 * A visitor's request under /api/, answered by the backend. `client`: who is asking, as the
	 * one-job rule counts them (null: on this machine, no limit). See TunnelDown.
	 */
	async forward(req: Request, client: string | null): Promise<Response> {
		const s = this.session;
		if (!s) return offline();
		if (s.pending.size >= MAX_PENDING)
			return fail(503, 'queue-full', 'The cloud is busy. Try again in a few minutes.');
		const url = new URL(req.url);
		if (!url.pathname.startsWith('/api/')) return fail(404, 'not-found', 'Not found.');
		let body: string | null = null;
		if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'DELETE') {
			body = await readCapped(req, MAX_BODY);
			if (body === null) return fail(413, 'bad-request', 'The request is too large.');
		}
		if (s.ended) return offline();
		const headers: Record<string, string> = {};
		for (const h of FORWARDED_HEADERS) {
			const v = req.headers.get(h);
			if (v !== null) headers[h] = v;
		}
		const id = crypto.randomUUID();
		return new Promise<Response>((resolve) => {
			const p: Pending = {
				resolve,
				stream: null,
				timer: setTimeout(() => {
					this.drop(s, id);
					resolve(fail(504, 'offline', 'The cloud did not answer.'));
				}, this.answerTimeoutMs)
			};
			s.pending.set(id, p);
			// the visitor is gone: before the answer began, or from its event stream (which its
			// stream's cancel() says too)
			req.signal.addEventListener(
				'abort',
				() => {
					if (s.pending.get(id) === p) this.drop(s, id);
				},
				{ once: true }
			);
			s.send({
				type: 'request',
				id,
				method: req.method,
				path: url.pathname + url.search,
				headers,
				body,
				client
			});
		});
	}

	/** GET /api/status: whether a backend is connected, now and whenever that changes. */
	status(req: Request): Response {
		let close = () => {};
		const stream = new ReadableStream<Uint8Array>({
			start: (c) => {
				let open = true;
				const write = (text: string) => {
					if (!open) return;
					try {
						c.enqueue(enc.encode(text));
					} catch {
						close();
					}
				};
				const send = (online: boolean) => write(`data: ${JSON.stringify({ online })}\n\n`);
				const timer = setInterval(() => write(': ping\n\n'), this.pingMs);
				this.watchers.add(send);
				close = () => {
					if (!open) return;
					open = false;
					clearInterval(timer);
					this.watchers.delete(send);
					try {
						c.close();
					} catch {
						/* already closed */
					}
				};
				write('retry: 5000\n\n');
				send(this.online);
			},
			cancel: () => close()
		});
		req.signal.addEventListener('abort', () => close(), { once: true });
		return new Response(stream, { headers: SSE_HEADERS });
	}
}
