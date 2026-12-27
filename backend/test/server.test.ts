// The server end to end with the mock engine (no GPU work, no model download but the 2.5 MB
// tokenizer, cached in models/), driven by the page's own client (src/lib/remote/client.ts).
// TRUST_PROXY lets one machine play several clients through X-Forwarded-For.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RemoteClient, RemoteError } from '../../src/lib/remote/client';
import { solvePow } from '../../src/lib/remote/pow';
import type { Challenge, JobBody, RemoteInfo, SongJob } from '../../src/lib/remote/protocol';
import { CancelledError } from '../../src/lib/yue2/cancelled';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import { defaultRequest } from '../../src/lib/yue2/request';

// These tests wait for whole (mock) songs, and the first downloads the tokenizer: seconds on a
// laptop, more on a CI runner. Past bun's 5 s default a timed-out test also takes the server
// down with it (bun kills the processes it left), failing every test after it.
setDefaultTimeout(60_000);

const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const ORIGIN = 'https://app.example';
let server: Bun.Subprocess;
let results: string;

const job = (over: Partial<GenerateLike> = {}): SongJob => ({
	kind: 'generate',
	selection: { engine: 'mock', model: 'ftw-4.6b', weights: 'mock', decoder: 'map-vae' },
	request: { ...defaultRequest(), duration: 6, lmSeed: 1, seed: 2, ...over }
});
type GenerateLike = ReturnType<typeof defaultRequest>;

/** A client that claims the address `ip` (the server trusts one proxy hop). */
function clientAs(ip: string): RemoteClient {
	return new RemoteClient(base, (input, init = {}) => {
		const headers = new Headers(init.headers);
		headers.set('X-Forwarded-For', ip);
		headers.set('Origin', ORIGIN);
		return fetch(input, { ...init, headers });
	});
}

async function post(body: unknown, ip: string) {
	return fetch(`${base}/api/jobs`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
		body: JSON.stringify(body)
	});
}

async function solved(): Promise<JobBody['pow']> {
	const ch = (await (await fetch(`${base}/api/challenge`)).json()) as Challenge;
	return { challenge: ch.challenge, nonce: await solvePow(ch.challenge, ch.bits) };
}

beforeAll(async () => {
	results = await mkdtemp(join(tmpdir(), 'yue2-test-'));
	server = Bun.spawn({
		cmd: [process.execPath, join(import.meta.dir, '../src/index.ts')],
		env: {
			...process.env,
			PORT: String(port),
			HOST: '127.0.0.1',
			ALLOW_MOCK: '1',
			// one model and decoder: the 3B is refused below (the default runs every model)
			ALLOW_MODELS: 'ftw-4.6b:Q6_K',
			ALLOW_DECODERS: 'rs-x3-v1',
			PREFETCH: '0',
			POW_BITS: '8',
			TRUST_PROXY: '1',
			CORS_ORIGINS: ORIGIN,
			MODELS_DIR: join(import.meta.dir, '../models'),
			RESULTS_DIR: results
		},
		stdout: 'ignore',
		stderr: 'inherit'
	});
	for (let i = 0; i < 100; i++) {
		const ok = await fetch(`${base}/healthz`).then(
			(r) => r.ok,
			() => false
		);
		if (ok) return;
		await Bun.sleep(100);
	}
	throw new Error('The server did not start.');
});

afterAll(async () => {
	server.kill();
	await server.exited;
	await rm(results, { recursive: true, force: true });
});

describe('the remote server', () => {
	test('describes itself', async () => {
		const info = (await (await fetch(`${base}/api/info`)).json()) as RemoteInfo;
		expect(info).toMatchObject({ waiting: 0, running: false, mock: true, maxQueue: 20 });
		expect(info.models['ftw-4.6b']).toEqual(['Q6_K']);
		expect(info).toMatchObject({ engine: 'webgpu', emphasis: true, local: false });
		expect(info.kinds).toEqual(['plan', 'generate', 'music', 'render']);
		// it only makes sounds: the page takes them apart itself
		expect([info.splitters, info.hears]).toEqual([undefined, undefined]);
		for (const path of ['jobs/split?splitter=bs-roformer-sw', 'hear']) {
			const res = await fetch(`${base}/api/${path}`, { method: 'POST', body: new Uint8Array(8) });
			expect([path, res.status]).toEqual([path, 422]);
		}
	});

	test('answers CORS for its origin only', async () => {
		const pre = await fetch(`${base}/api/jobs`, {
			method: 'OPTIONS',
			headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' }
		});
		expect(pre.status).toBe(204);
		expect(pre.headers.get('access-control-allow-origin')).toBe(ORIGIN);
		expect(pre.headers.get('access-control-allow-methods')).toContain('DELETE');
		const other = await fetch(`${base}/api/info`, { headers: { Origin: 'https://evil.example' } });
		expect(other.status).toBe(403);
		expect(other.headers.get('access-control-allow-origin')).toBeNull();
		// this server has no page of its own (SERVE_SITE): one that seems to be is no exception
		const Host = `rebound.example:${port}`;
		const own = await fetch(`${base}/api/info`, { headers: { Host, Origin: `http://${Host}` } });
		expect(own.status).toBe(403);
	});

	test('wants a proof of work', async () => {
		const res = await post({ ...job() }, '10.0.0.9');
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: 'pow' });
	});

	test('makes a song with the progress of a local run', async () => {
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

	test('writes music and paints it, a song and a window: the studio’s raw sound', async () => {
		const c = clientAs('10.0.3.1');
		const events: PipelineEvent[] = [];
		const on = {
			onQueue: () => {},
			onStart: () => {},
			onEvent: (e: PipelineEvent) => events.push(e)
		};
		const { selection, request } = job({
			abc: 'X:1\nM:4/4\nK:G\n"G" G4 B4 |',
			duration: 4,
			steps: 8
		});
		const keep = Array.from({ length: 10 }, (_, i) => 6700 + i);
		const music = await c.music({ selection, request, keep }, on);
		expect(music.kept).toBe(10);
		expect(music.tokens.slice(0, 10)).toEqual(keep);
		expect(music.tokens).toHaveLength(100);
		expect(music.lmSeed).toBe(1);
		expect(music.timings.music?.units).toBe(90);

		const { tokens } = music;
		const song = await c.render({ selection, request, tokens }, on);
		expect(song).toMatchObject({ audioFrom: 0, audioFrames: 100, seed: 2 });
		expect(song.latents).toHaveLength(100 * 64);
		expect(song.audio).toHaveLength(2 * 100 * 1920);
		// the mock sings at a quarter of full scale; a normalised sound would reach it
		const peak = song.audio.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
		expect(peak).toBeGreaterThan(0.1);
		expect(peak).toBeLessThan(0.5);

		const window = {
			from: 40,
			to: 60,
			margin: 15,
			known: song.latents.slice(25 * 64, 75 * 64)
		};
		// before the window, what the song has elsewhere: no solver would find that by itself
		window.known.set(song.latents.subarray(60 * 64, 75 * 64));
		const part = await c.render({ selection, request, tokens, window }, on);
		expect(part).toMatchObject({ audioFrom: 25, audioFrames: 50 });
		expect(part.latents).toHaveLength(20 * 64);
		expect(part.audio).toHaveLength(2 * 50 * 1920);
		// the margins are held to what was known, to the bit: they sound as those latents did
		const frames = (audio: Float32Array, from: number, to: number) =>
			audio.subarray(from * 1920, to * 1920);
		expect(frames(part.audio, 0, 15)).toEqual(frames(song.audio, 60, 75));
		expect(frames(part.audio, 35, 50)).toEqual(frames(song.audio, 60, 75));
		expect(frames(song.audio, 25, 40)).not.toEqual(frames(song.audio, 60, 75));
		expect(events.filter((e) => e.type === 'stage').map((e) => e.stage)).toContain('sound');
	});

	test('refuses a studio job that makes no sense, before it is queued', async () => {
		const { selection, request } = job({ abc: 'X:1\nK:G\nG4|' });
		const c = clientAs('10.0.3.2');
		const on = { onQueue: () => {}, onStart: () => {}, onEvent: () => {} };
		const render = c.render(
			{ selection, request, tokens: [1, 2, 3], window: { from: 2, to: 9 } },
			on
		);
		expect(await render.catch((e: unknown) => e)).toMatchObject({ code: 'bad-request' });
		const release = await fetch(`${base}/api/release`, { method: 'POST' });
		// nobody's own machine: LOCAL isn't set
		expect(release.status).toBe(403);
	});

	test('takes no body past its limit', async () => {
		const res = await fetch(`${base}/api/jobs`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: `"${'x'.repeat(1 << 20)}"`
		});
		expect(res.status).toBe(413);
	});

	test('queues a second client behind the first, one job per client, cancels', async () => {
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
		// the same client again: refused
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
		const info = (await (await fetch(`${base}/api/info`)).json()) as RemoteInfo;
		expect(info).toMatchObject({ waiting: 1, running: true });
		b.abort();
		expect(runB).rejects.toBeInstanceOf(CancelledError);
		a.abort();
		expect(runA).rejects.toBeInstanceOf(CancelledError);
		await runA.catch(() => {});
		await runB.catch(() => {});
		// both slots are free again
		for (let i = 0; i < 50; i++) {
			const s = (await (await fetch(`${base}/api/info`)).json()) as RemoteInfo;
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

	test('lets a client on this machine queue more than one song', async () => {
		// no X-Forwarded-For: the peer, 127.0.0.1, is the client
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
		expect((await fetch(`${base}/api/jobs/nope/latents`)).status).toBe(404);
		// it serves no site
		expect((await fetch(`${base}/`)).status).toBe(404);
	});
});
