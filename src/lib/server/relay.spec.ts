// The tunnel: the site's relay and the backend's client (src/lib/remote/tunnel-client.ts) wired
// to each other in memory, the client's requests going straight to the relay's methods.
import { afterEach, describe, expect, it } from 'vitest';
import { TunnelClient } from '../remote/tunnel-client';
import { readEvents } from '../remote/sse';
import { Relay, type RelayOptions } from './relay';

const TOKEN = 'k3y';
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
	for (const f of cleanup.splice(0)) await f();
});

/** The backend's requests, answered by the relay's routes (src/routes/tunnel). */
function linkTo(relay: Relay) {
	return async (input: string, init?: RequestInit) => {
		const req = new Request(input, init);
		const { pathname } = new URL(req.url);
		if (pathname === '/tunnel')
			return req.method === 'GET' ? relay.connect(req) : relay.frames(req);
		const m = pathname.match(/^\/tunnel\/(.+)$/);
		if (m) return relay.answer(req, decodeURIComponent(m[1]));
		throw new Error(`unexpected ${pathname}`);
	};
}

function makeRelay(opts: Partial<RelayOptions> = {}) {
	return new Relay({ token: TOKEN, commit: 'abc123', log: () => {}, ...opts });
}

/** A backend connected to `relay`, answering with `handle`; resolves once the site said hello. */
async function backend(
	relay: Relay,
	handle: (req: Request, client: string | null) => Response | Promise<Response>,
	opts: { token?: string; pingMs?: number } = {}
) {
	let hello!: (commit: string) => void;
	const said = new Promise<string>((r) => (hello = r));
	const client = new TunnelClient({
		site: 'http://site.test',
		token: opts.token ?? TOKEN,
		commit: 'def456',
		handle,
		onHello: (h) => hello(h.commit),
		log: () => {},
		fetch: linkTo(relay),
		pingMs: opts.pingMs
	});
	client.start();
	cleanup.push(() => client.stop());
	return { client, commit: await said };
}

const visit = (relay: Relay, path: string, init?: RequestInit, client: string | null = '1.2.3.4') =>
	relay.forward(new Request(`http://site.test${path}`, init), client);

async function until(f: () => boolean, ms = 2000) {
	for (const end = Date.now() + ms; !f();) {
		if (Date.now() > end) throw new Error('timed out');
		await new Promise((r) => setTimeout(r, 5));
	}
}

/** The first message of the status stream. */
async function statusNow(relay: Relay): Promise<{ online: boolean }> {
	const abort = new AbortController();
	const res = relay.status(new Request('http://site.test/api/status', { signal: abort.signal }));
	for await (const { data } of readEvents(res.body!)) {
		abort.abort();
		return JSON.parse(data) as { online: boolean };
	}
	throw new Error('no status');
}

describe('the relay without a backend', () => {
	it('answers 503 offline, and says so on the status stream', async () => {
		const relay = makeRelay();
		const res = await visit(relay, '/api/info');
		expect(res.status).toBe(503);
		expect(await res.json()).toMatchObject({ code: 'offline' });
		expect(await statusNow(relay)).toEqual({ online: false });
	});

	it('refuses a backend with another key, and any without a key set', async () => {
		const wrong = makeRelay().connect(
			new Request('http://site.test/tunnel', { headers: { Authorization: 'Bearer nope' } })
		);
		expect(wrong.status).toBe(401);
		const none = makeRelay({ token: null }).connect(
			new Request('http://site.test/tunnel', { headers: { Authorization: 'Bearer ' } })
		);
		expect(none.status).toBe(401);
	});
});

describe('the relay with a backend', () => {
	it('tells the backend the site’s commit, and the pages that the cloud is there', async () => {
		const relay = makeRelay();
		const { commit } = await backend(relay, () => new Response('x'));
		expect(commit).toBe('abc123');
		expect(relay.online).toBe(true);
		expect(await statusNow(relay)).toEqual({ online: true });
	});

	it('hands over a request and its answer as they are, with who is asking', async () => {
		const relay = makeRelay();
		let seen: { method: string; url: string; headers: string[]; body: string; client: unknown };
		await backend(relay, async (req, client) => {
			seen = {
				method: req.method,
				url: req.url,
				headers: [...req.headers.keys()].sort(),
				body: await req.text(),
				client
			};
			return Response.json({ id: 'j1', ahead: 0 }, { status: 201 });
		});
		const res = await visit(
			relay,
			'/api/jobs?x=1',
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Cookie: 'secret=1', 'X-Other': 'no' },
				body: '{"a":1}'
			},
			'203.0.113.7'
		);
		expect(res.status).toBe(201);
		expect(res.headers.get('content-type')).toContain('application/json');
		expect(await res.json()).toEqual({ id: 'j1', ahead: 0 });
		expect(seen!).toEqual({
			method: 'POST',
			url: 'http://backend.invalid/api/jobs?x=1',
			// no cookies, nothing else of the visitor's
			headers: ['content-type'],
			body: '{"a":1}',
			client: '203.0.113.7'
		});
	});

	it('passes a binary answer through byte for byte', async () => {
		const relay = makeRelay();
		const bytes = new Uint8Array(300_000).map((_, i) => (i * 7) % 256);
		await backend(relay, () => new Response(bytes, { headers: { 'Content-Type': 'audio/wav' } }));
		const res = await visit(relay, '/api/jobs/j1/audio');
		expect(res.headers.get('content-type')).toBe('audio/wav');
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
	});

	it('relays an event stream as it is written', async () => {
		const relay = makeRelay();
		await backend(relay, () => {
			const enc = new TextEncoder();
			const body = new ReadableStream<Uint8Array>({
				async start(c) {
					c.enqueue(enc.encode('id: 1\ndata: one\n\n'));
					await new Promise((r) => setTimeout(r, 20));
					c.enqueue(enc.encode('id: 2\ndata: two\n\n'));
					c.close();
				}
			});
			return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
		});
		const res = await visit(relay, '/api/jobs/j1/events');
		expect(res.headers.get('content-type')).toBe('text/event-stream');
		const got: string[] = [];
		for await (const { data } of readEvents(res.body!)) got.push(data);
		expect(got).toEqual(['one', 'two']);
	});

	it('stops the backend’s stream when its visitor leaves', async () => {
		const relay = makeRelay();
		let aborted = false;
		await backend(relay, (req) => {
			req.signal.addEventListener('abort', () => (aborted = true));
			const body = new ReadableStream<Uint8Array>({
				start: (c) => c.enqueue(new TextEncoder().encode(': open\n\n'))
			});
			return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
		});
		const res = await visit(relay, '/api/jobs/j1/events');
		const reader = res.body!.getReader();
		await reader.read();
		await reader.cancel();
		await until(() => aborted);
		expect(aborted).toBe(true);
	});

	it('holds a visitor’s body to 1 MB', async () => {
		const relay = makeRelay();
		let called = false;
		await backend(relay, () => ((called = true), new Response('')));
		const res = await visit(relay, '/api/jobs', { method: 'POST', body: 'x'.repeat(1_100_000) });
		expect(res.status).toBe(413);
		expect(called).toBe(false);
	});

	it('fails what waits and closes what streams when the backend goes', async () => {
		const relay = makeRelay();
		let release!: () => void;
		const { client } = await backend(relay, (req) =>
			req.url.endsWith('/events')
				? new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array([58, 10])) }), {
						headers: { 'Content-Type': 'text/event-stream' }
					})
				: new Promise<Response>((r) => (release = () => r(new Response('late'))))
		);
		const stream = await visit(relay, '/api/jobs/j1/events');
		const waiting = visit(relay, '/api/info');
		await until(() => release !== undefined);
		await client.stop();
		expect((await waiting).status).toBe(503);
		// the stream ends (the page reconnects and asks again)
		const reader = stream.body!.getReader();
		for (;;) if ((await reader.read()).done) break;
		expect(relay.online).toBe(false);
		release();
	});

	it('takes a silent backend for gone', async () => {
		const relay = makeRelay({ silenceMs: 60, pingMs: 10 });
		// no heartbeat within the relay's patience
		await backend(relay, () => new Response(''), { pingMs: 10_000 });
		expect(relay.online).toBe(true);
		await until(() => !relay.online);
		expect(relay.online).toBe(false);
	});

	it('lets the newest connection of the backend replace the old one', async () => {
		const relay = makeRelay();
		const logs: string[] = [];
		const first = new TunnelClient({
			site: 'http://site.test',
			token: TOKEN,
			handle: () => new Response('first'),
			log: (m) => logs.push(m),
			fetch: linkTo(relay)
		});
		first.start();
		cleanup.push(() => first.stop());
		await until(() => first.connected);
		const changes: boolean[] = [];
		const abort = new AbortController();
		const status = relay.status(
			new Request('http://site.test/api/status', { signal: abort.signal })
		);
		cleanup.push(() => abort.abort());
		void (async () => {
			for await (const { data } of readEvents(status.body!))
				changes.push((JSON.parse(data) as { online: boolean }).online);
		})();
		await backend(relay, () => new Response('second'));
		const res = await visit(relay, '/api/info');
		expect(await res.text()).toBe('second');
		// the pages never saw the cloud go
		expect(changes.every(Boolean)).toBe(true);
		// the replaced one says why, and doesn't take the place back at once
		await until(() => !first.connected);
		expect(logs.join('\n')).toContain('another backend');
		expect(await (await visit(relay, '/api/info')).text()).toBe('second');
	});
});
