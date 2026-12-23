// The cloud backend's end of the tunnel (tunnel.ts): it connects to the site, answers each
// request the site hands it with `handle`, as an HTTP server would, and sends the answer back.
// It connects again whenever the connection drops, for as long as it runs. Used by the backend
// (backend/src/index.ts) and by tests that stand in for it.

import type { Fetcher } from './client';
import { readEvents } from './sse';
import {
	PING_MS,
	SILENCE_MS,
	TUNNEL_HEADER,
	TUNNEL_PROTOCOL,
	type TunnelDown,
	type TunnelFrame
} from './tunnel';

export interface TunnelClientOptions {
	/** The site's address, e.g. https://kernel.band. */
	site: string;
	/** BACKEND_TOKEN, as the site has it. */
	token: string;
	/** The commit this backend runs, told to the site (for its log). */
	commit?: string;
	/**
	 * Answer a visitor's request (an /api/ path on any host), as an HTTP server would. `client`:
	 * who is asking (TunnelDown). An answer of type text/event-stream is relayed as it is written.
	 */
	handle(req: Request, client: string | null): Response | Promise<Response>;
	/** Connected: the site said who it is (on every connection). */
	onHello?(hello: Extract<TunnelDown, { type: 'hello' }>): void;
	/** The connection dropped (it is made again). */
	onDisconnect?(): void;
	log?: (message: string) => void;
	/** How requests are made (tests). */
	fetch?: Fetcher;
	/** Heartbeat interval, and the site's silence after which the connection is made again. */
	pingMs?: number;
	silenceMs?: number;
}

/**
 * Waits between connection attempts: doubling from 1 s up to this, after a failure. Short: a site
 * being deployed again is back in seconds, and the pages following a job wait for the backend.
 */
const MAX_BACKOFF_MS = 10_000;
/** The site refused the token, or another backend took the place: no use asking often. */
const REFUSED_BACKOFF_MS = 60_000;

/** One connection to the site. */
interface Session {
	id: string;
	/** Aborts the connection (it is made again). */
	conn: AbortController;
	/** Requests being answered, by id. */
	inflight: Map<string, AbortController>;
	/** Frames not yet sent, in order. */
	outbox: TunnelFrame[];
	sending: boolean;
	closed: boolean;
}

export class TunnelClient {
	private stopped = false;
	private conn: AbortController | null = null;
	private loop: Promise<void> | null = null;
	/** Ends the wait before the next connection attempt. */
	private wake: (() => void) | null = null;
	private readonly site: string;
	private readonly fetch: Fetcher;
	private readonly log: (message: string) => void;
	private readonly pingMs: number;
	private readonly silenceMs: number;
	/** Connected now (the site said hello). */
	connected = false;

	constructor(private opts: TunnelClientOptions) {
		this.site = opts.site.replace(/\/+$/, '');
		this.fetch = opts.fetch ?? ((input, init) => fetch(input, init));
		this.log = opts.log ?? ((m) => console.log(m));
		this.pingMs = opts.pingMs ?? PING_MS;
		this.silenceMs = opts.silenceMs ?? SILENCE_MS;
	}

	start() {
		this.loop ??= this.run();
	}

	/** Disconnect for good; whatever was being answered is dropped. */
	async stop() {
		this.stopped = true;
		this.conn?.abort();
		this.wake?.();
		await this.loop;
	}

	private auth(session?: Session): Record<string, string> {
		const h: Record<string, string> = { Authorization: `Bearer ${this.opts.token}` };
		if (session) h[TUNNEL_HEADER.session] = session.id;
		return h;
	}

	private async run() {
		let failures = 0;
		while (!this.stopped) {
			const conn = new AbortController();
			this.conn = conn;
			let session: Session | null = null;
			let refused = false;
			let heartbeat: ReturnType<typeof setInterval> | undefined;
			let watchdog: ReturnType<typeof setTimeout> | undefined;
			const alive = () => {
				clearTimeout(watchdog);
				watchdog = setTimeout(() => conn.abort(), this.silenceMs);
			};
			try {
				alive();
				const res = await this.fetch(`${this.site}/tunnel`, {
					headers: {
						...this.auth(),
						Accept: 'text/event-stream',
						[TUNNEL_HEADER.commit]: this.opts.commit ?? '',
						[TUNNEL_HEADER.protocol]: String(TUNNEL_PROTOCOL)
					},
					signal: conn.signal
				});
				if (res.status === 401) {
					refused = true;
					this.log('cloud: the site refused this backend’s token (BACKEND_TOKEN)');
				} else if (!res.ok || !res.body) {
					this.log(`cloud: the site answered HTTP ${res.status}`);
				} else {
					for await (const { data } of readEvents(res.body, alive)) {
						const msg = JSON.parse(data) as TunnelDown;
						if (msg.type === 'hello') {
							session = {
								id: msg.session,
								conn,
								inflight: new Map(),
								outbox: [],
								sending: false,
								closed: false
							};
							const s = session;
							heartbeat = setInterval(() => void this.flush(s, true), this.pingMs);
							failures = 0;
							this.connected = true;
							this.opts.onHello?.(msg);
						} else if (!session) continue;
						else if (msg.type === 'request') void this.answer(session, msg);
						else if (msg.type === 'abort') session.inflight.get(msg.id)?.abort();
						else if (msg.type === 'bye') {
							refused = true;
							this.log(
								'cloud: another backend connected to the site with this key, in this one’s place'
							);
						}
					}
				}
			} catch (e) {
				if (!this.stopped && !conn.signal.aborted)
					this.log(`cloud: can’t reach the site: ${e instanceof Error ? e.message : String(e)}`);
			} finally {
				clearTimeout(watchdog);
				clearInterval(heartbeat);
				conn.abort();
				if (session) {
					session.closed = true;
					for (const c of session.inflight.values()) c.abort();
					this.connected = false;
					this.opts.onDisconnect?.();
				}
			}
			if (this.stopped) break;
			failures++;
			const wait = refused
				? REFUSED_BACKOFF_MS
				: Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failures - 1, 10));
			if (failures > 1 || refused) this.log(`cloud: connecting again in ${wait / 1000} s`);
			await new Promise<void>((resolve) => {
				const t = setTimeout(resolve, wait);
				// stop() during the wait ends it at once
				this.wake = () => {
					clearTimeout(t);
					resolve();
				};
			});
			this.wake = null;
		}
	}

	/** Answer request `msg` with `handle`, and send the answer back. */
	private async answer(s: Session, msg: Extract<TunnelDown, { type: 'request' }>) {
		const ac = new AbortController();
		s.inflight.set(msg.id, ac);
		try {
			let res: Response;
			try {
				const req = new Request(new URL(msg.path, 'http://backend.invalid'), {
					method: msg.method,
					headers: msg.headers,
					body: msg.body,
					signal: ac.signal
				});
				res = await this.opts.handle(req, msg.client);
			} catch (e) {
				console.error(`${msg.method} ${msg.path} failed:`, e);
				res = Response.json({ error: 'The cloud failed.', code: 'bad-request' }, { status: 500 });
			}
			if (s.closed || ac.signal.aborted) {
				await res.body?.cancel().catch(() => {});
				return;
			}
			if (res.ok && res.body && res.headers.get('content-type')?.startsWith('text/event-stream'))
				await this.stream(s, msg.id, res.body, ac.signal);
			else await this.post(s, msg.id, res);
		} finally {
			s.inflight.delete(msg.id);
		}
	}

	/** An event stream, sent as frames as it is written, until it ends or its visitor leaves. */
	private async stream(
		s: Session,
		id: string,
		body: ReadableStream<Uint8Array>,
		signal: AbortSignal
	) {
		const reader = body.getReader();
		const stop = () => void reader.cancel().catch(() => {});
		signal.addEventListener('abort', stop, { once: true });
		const text = new TextDecoder();
		this.push(s, { id, type: 'open' });
		try {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				this.push(s, { id, type: 'data', data: text.decode(value, { stream: true }) });
			}
		} catch {
			/* stopped */
		} finally {
			signal.removeEventListener('abort', stop);
			if (!signal.aborted) this.push(s, { id, type: 'end' });
		}
	}

	/** A whole answer: one POST, its body as it is (a song's WAV is read from its file). */
	private async post(s: Session, id: string, res: Response) {
		const headers: Record<string, string> = {
			...this.auth(s),
			'Content-Type': 'application/octet-stream',
			[TUNNEL_HEADER.status]: String(res.status)
		};
		const type = res.headers.get('content-type');
		if (type) headers[TUNNEL_HEADER.type] = type;
		try {
			const body = res.body ? await res.blob() : null;
			const up = await this.fetch(`${this.site}/tunnel/${encodeURIComponent(id)}`, {
				method: 'POST',
				headers,
				body,
				signal: s.conn.signal
			});
			await up.body?.cancel().catch(() => {});
			// 410: its visitor left. 409: this connection is over on the site: make another.
			if (up.status === 409) s.conn.abort();
		} catch {
			// the site can't be reached: the connection is broken, make another
			s.conn.abort();
		}
	}

	private push(s: Session, frame: TunnelFrame) {
		if (s.closed) return;
		s.outbox.push(frame);
		void this.flush(s);
	}

	/**
	 * Send the frames waiting, one POST at a time so that they arrive in order. `heartbeat`: send
	 * even when there are none (the site takes a backend silent for long for gone). A POST that
	 * fails breaks the connection: the site then closes its streams, and their pages reconnect.
	 */
	private async flush(s: Session, heartbeat = false) {
		if (s.sending || s.closed || (!heartbeat && !s.outbox.length)) return;
		s.sending = true;
		try {
			do {
				const batch = s.outbox.splice(0);
				const res = await this.fetch(`${this.site}/tunnel`, {
					method: 'POST',
					headers: { ...this.auth(s), 'Content-Type': 'application/json' },
					body: JSON.stringify(batch),
					signal: s.conn.signal
				});
				await res.body?.cancel().catch(() => {});
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
			} while (s.outbox.length && !s.closed);
		} catch (e) {
			if (!s.closed)
				this.log(`cloud: lost the site: ${e instanceof Error ? e.message : String(e)}`);
			s.conn.abort();
		} finally {
			s.sending = false;
		}
	}
}
