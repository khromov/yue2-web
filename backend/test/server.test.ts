// The backend end to end with the mock engine (no GPU work, no model download but the 2.5 MB
// tokenizer, cached in models/), behind the site's own relay (src/lib/server/relay.ts) on a stand-in
// site, driven by the page's own client (src/lib/remote/client.ts): the backend connects out, the
// visitors' requests come in through the tunnel. X-Test-Client plays several visitors (the
// address the site would see); without it, a visitor on this machine.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RemoteClient, RemoteError } from '../../src/lib/remote/client';
import { solvePow } from '../../src/lib/remote/pow';
import type { Challenge, JobBody, RemoteInfo } from '../../src/lib/remote/protocol';
import { Relay } from '../../src/lib/server/relay';
import { CancelledError } from '../../src/lib/yue2/cancelled';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import { defaultRequest } from '../../src/lib/yue2/request';

// These tests wait for whole (mock) songs, and the first downloads the tokenizer: seconds on a
// laptop, more on a CI runner. Past bun's 5 s default a timed-out test also takes the backend
// down with it (bun kills the processes it left), failing every test after it.
setDefaultTimeout(60_000);

const TOKEN = 'test-token';
let site: Bun.Server<undefined>;
let base: string;
let relay: Relay;
/** Cuts the backend's current connection to the site (it connects again). */
let cut: () => void = () => {};
let backend: Bun.Subprocess;
let results: string;

/** The stand-in site: the routes of src/routes/api and src/routes/tunnel, on the relay. */
function serveSite() {
	relay = new Relay({ token: TOKEN, commit: '', log: () => {} });
	site = Bun.serve({
		port: 0,
		hostname: '127.0.0.1',
		fetch(req, server) {
			const { pathname } = new URL(req.url);
			let res: Response | Promise<Response>;
			const answer = pathname.match(/^\/tunnel\/([^/]+)$/);
			if (pathname === '/tunnel' && req.method === 'GET') {
				const conn = relay.connect(req);
				if (!conn.body) return conn;
				// a connection the test can cut, as a network failure would
				const stop = new AbortController();
				const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
				void conn.body.pipeTo(writable, { signal: stop.signal }).catch(() => {});
				cut = () => stop.abort();
				res = new Response(readable, conn);
			} else if (pathname === '/tunnel' && req.method === 'POST') res = relay.frames(req);
			else if (answer && req.method === 'POST') res = relay.answer(req, answer[1]!);
			else if (pathname === '/api/status') res = relay.status(req);
			else if (pathname.startsWith('/api/'))
				res = relay.forward(req, req.headers.get('x-test-client'));
			else res = new Response('Not found', { status: 404 });
			// as adapter-bun does: no idle timeout for event streams
			return Promise.resolve(res).then((r) => {
				if (r.headers.get('content-type')?.startsWith('text/event-stream')) server.timeout(req, 0);
				return r;
			});
		}
	});
	base = `http://127.0.0.1:${site.port}`;
}

const job = (over: Partial<GenerateLike> = {}): Omit<JobBody, 'pow'> => ({
	kind: 'generate',
	selection: { engine: 'mock', model: 'ftw-4.6b', weights: 'mock', decoder: 'map-vae' },
	request: { ...defaultRequest(), duration: 6, lmSeed: 1, seed: 2, ...over }
});
type GenerateLike = ReturnType<typeof defaultRequest>;

/** A visitor at address `ip`, as the site would count them. */
function clientAs(ip: string): RemoteClient {
	return new RemoteClient(base, (input, init = {}) => {
		const headers = new Headers(init.headers);
		headers.set('X-Test-Client', ip);
		return fetch(input, { ...init, headers });
	});
}

async function post(body: unknown, ip: string) {
	return fetch(`${base}/api/jobs`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Test-Client': ip },
		body: JSON.stringify(body)
	});
}

async function solved(): Promise<JobBody['pow']> {
	const ch = (await (await fetch(`${base}/api/challenge`)).json()) as Challenge;
	return { challenge: ch.challenge, nonce: await solvePow(ch.challenge, ch.bits) };
}

const info = async () => (await (await fetch(`${base}/api/info`)).json()) as RemoteInfo;

beforeAll(async () => {
	serveSite();
	results = await mkdtemp(join(tmpdir(), 'yue2-test-'));
	backend = Bun.spawn({
		cmd: [process.execPath, join(import.meta.dir, '../src/index.ts')],
		env: {
			...process.env,
			SITE_URL: base,
			BACKEND_TOKEN: TOKEN,
			ALLOW_MOCK: '1',
			// one model and decoder: the 3B is refused below (the default runs every model)
			ALLOW_MODELS: 'ftw-4.6b:Q6_K',
			ALLOW_DECODERS: 'rs-x3-v1',
			PREFETCH: '0',
			POW_BITS: '8',
			AUTO_UPDATE: '0',
			MODELS_DIR: join(import.meta.dir, '../models'),
			RESULTS_DIR: results
		},
		stdout: 'ignore',
		stderr: 'inherit'
	});
	for (let i = 0; i < 100 && !relay.online; i++) await Bun.sleep(100);
	if (!relay.online) throw new Error('The backend did not connect.');
});

afterAll(async () => {
	backend.kill();
	await backend.exited;
	await site.stop(true);
	await rm(results, { recursive: true, force: true });
});

describe('the cloud backend, through the tunnel', () => {
	test('describes itself', async () => {
		expect(await info()).toMatchObject({ waiting: 0, running: false, mock: true, maxQueue: 20 });
		expect((await info()).models['ftw-4.6b']).toEqual(['Q6_K']);
	});

	test('the site refuses a backend with another key', async () => {
		const res = await fetch(`${base}/tunnel`, { headers: { Authorization: 'Bearer nope' } });
		expect(res.status).toBe(401);
		expect(relay.online).toBe(true);
	});

	test('wants a proof of work', async () => {
		const res = await post({ ...job() }, '10.0.0.9');
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: 'pow' });
	});

	test('makes a song with the progress of a local run, its WAV through the tunnel', async () => {
		const events: PipelineEvent[] = [];
		let started = false;
		const { result, wav } = await clientAs('10.0.0.1').run(job(), {
			onQueue: () => {},
			onStart: () => (started = true),
			onEvent: (e) => events.push(e)
		});
		expect(started).toBe(true);
		const stages = events.filter((e) => e.type === 'stage').map((e) => e.stage);
		expect(stages).toEqual([
			'engine',
			'tokenizer',
			'load-ar',
			'score',
			'music',
			'load-nar',
			'sound',
			'load-vae',
			'decode'
		]);
		expect(result.kind).toBe('generate');
		if (result.kind !== 'generate') return;
		expect(result.result.score).toContain('K:G');
		expect(result.result.tokens.length).toBe(result.result.frames);
		expect(wav!.size).toBe(result.result.wavBytes);
		const head = new TextDecoder().decode(new Uint8Array(await wav!.slice(0, 4).arrayBuffer()));
		expect(head).toBe('RIFF');
	});

	test('plans a score alone', async () => {
		const { result, wav } = await clientAs('10.0.0.1').run(
			{ ...job(), kind: 'plan' },
			{ onQueue: () => {}, onStart: () => {}, onEvent: () => {} }
		);
		expect(wav).toBeNull();
		expect(result.kind === 'plan' && result.plan.score).toContain('K:G');
	});

	test('a song survives the tunnel dropping while it is made', async () => {
		let startedA!: () => void;
		const started = new Promise<void>((r) => (startedA = r));
		const stages: string[] = [];
		const run = clientAs('10.0.3.1').run(job({ duration: 20 }), {
			onQueue: () => {},
			onStart: () => startedA(),
			onEvent: (e) => {
				if (e.type === 'stage') stages.push(e.stage);
			}
		});
		await started;
		cut();
		// the page's stream ends with the connection; the backend connects again, the page follows
		// the job again from where it was
		const { result, wav } = await run;
		expect(result.kind).toBe('generate');
		expect(wav!.size).toBeGreaterThan(44);
		expect(stages.at(-1)).toBe('decode');
		expect(new Set(stages).size).toBe(stages.length);
		expect(relay.online).toBe(true);
	});

	test('queues a second visitor behind the first, one job per visitor, cancels', async () => {
		const a = new AbortController();
		const b = new AbortController();
		const placesB: number[] = [];
		let startedA!: () => void;
		const aStarted = new Promise<void>((r) => (startedA = r));
		const runA = clientAs('10.0.1.1').run(
			job({ duration: 30 }),
			{ onQueue: () => {}, onStart: () => startedA(), onEvent: () => {} },
			a.signal
		);
		await aStarted;
		// the same visitor again: refused
		const again = await post({ ...job(), pow: await solved() }, '10.0.1.1');
		expect(again.status).toBe(429);
		expect(await again.json()).toMatchObject({ code: 'ip-busy' });
		let queued!: () => void;
		const bQueued = new Promise<void>((r) => (queued = r));
		const runB = clientAs('10.0.1.2').run(
			job(),
			{
				onQueue: (ahead) => {
					placesB.push(ahead);
					queued();
				},
				onStart: () => {},
				onEvent: () => {}
			},
			b.signal
		);
		await bQueued;
		expect(placesB[0]).toBe(1);
		expect(await info()).toMatchObject({ waiting: 1, running: true });
		b.abort();
		expect(runB).rejects.toBeInstanceOf(CancelledError);
		a.abort();
		expect(runA).rejects.toBeInstanceOf(CancelledError);
		await runA.catch(() => {});
		await runB.catch(() => {});
		// both slots are free again
		for (let i = 0; i < 50; i++) {
			const s = await info();
			if (!s.running && s.waiting === 0) break;
			await Bun.sleep(100);
		}
		const after = await post({ ...job(), pow: await solved() }, '10.0.1.1');
		expect(after.status).toBe(201);
		const { id } = (await after.json()) as { id: string };
		expect((await fetch(`${base}/api/jobs/${id}`, { method: 'DELETE' })).status).toBe(204);
	});

	test('refuses what it does not run, in words the page can show', async () => {
		const c = clientAs('10.0.2.1');
		const run = c.run(
			{
				...job(),
				selection: { engine: 'webgpu-gguf', model: 'yue2-3b', weights: 'Q6_K', decoder: 'rs-x3-v1' }
			},
			{ onQueue: () => {}, onStart: () => {}, onEvent: () => {} }
		);
		expect(run).rejects.toBeInstanceOf(RemoteError);
		expect(run).rejects.toMatchObject({ code: 'not-offered' });
		await run.catch(() => {});
	});

	test('lets a visitor on this machine queue more than one song', async () => {
		// no X-Test-Client: the site found the visitor on its own machine
		const local = (body: unknown) =>
			fetch(`${base}/api/jobs`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body)
			});
		const a = await local({ ...job({ duration: 30 }), pow: await solved() });
		const b = await local({ ...job(), pow: await solved() });
		expect([a.status, b.status]).toEqual([201, 201]);
		for (const res of [a, b]) {
			const { id } = (await res.json()) as { id: string };
			await fetch(`${base}/api/jobs/${id}`, { method: 'DELETE' });
		}
	});

	test('says when a job is unknown', async () => {
		const res = await fetch(`${base}/api/jobs/nope/events`);
		expect(res.status).toBe(404);
		expect((await fetch(`${base}/api/jobs/nope/audio`)).status).toBe(404);
	});
});
