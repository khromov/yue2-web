// A person's own server end to end (LOCAL=1), with the Blood engine's stand-in (stub-blood.ts) and
// a small site beside the API, driven by the studio's own engine (src/lib/studio/engine/remote.ts).

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RemoteClient, SERVER_META } from '../../src/lib/remote/client';
import { solvePow } from '../../src/lib/remote/pow';
import type { ApiError, Challenge } from '../../src/lib/remote/protocol';
import { ServerEngine } from '../../src/lib/studio/engine/remote';
import { NATIVE_STEMS } from '../../src/lib/studio/separation/native';
import type { SplitProgress } from '../../src/lib/studio/separation/types';
import { CancelledError } from '../../src/lib/yue2/cancelled';
import { defaultRequest } from '../../src/lib/yue2/request';
import { bloodSetup } from './fixtures/blood-setup';

// as server.test.ts: the first run may download the tokenizer
setDefaultTimeout(60_000);

const port = 40000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q8_0',
	decoder: 'map-vae'
} as const;
const runs = { ...selection, weights: 'Q6_K', decoder: 'rs-x3-v2' } as const;
const request = (over: Partial<ReturnType<typeof defaultRequest>> = {}) => ({
	...defaultRequest(),
	abc: 'X:1\nK:C\nC|',
	seed: 7,
	lmSeed: 8,
	...over
});

let server: Bun.Subprocess;
/** The same for everybody: a proof of work, and songs of a second at most. */
let shared: Bun.Subprocess;
const sharedPort = port < 50_000 ? port + 1 : port - 1;
const sharedBase = `http://127.0.0.1:${sharedPort}`;
let dir: string;
let powSeen = false;
/** The page's client; it notes whether it was ever asked for a real proof of work. */
const client = new RemoteClient(base, async (input, init) => {
	const res = await fetch(input, init);
	if (input.endsWith('/challenge')) powSeen ||= ((await res.clone().json()) as Challenge).bits > 0;
	return res;
});
const engine = new ServerEngine(client);

/** A proof of work, as an address has it. */
async function proofFrom(address: string): Promise<string> {
	const { challenge, bits } = (await (await fetch(`${address}/api/challenge`)).json()) as Challenge;
	return new URLSearchParams({ challenge, nonce: await solvePow(challenge, bits) }).toString();
}

async function answers(address: string) {
	for (let i = 0; i < 100; i++) {
		const ok = await fetch(`${address}/healthz`).then(
			(r) => r.ok,
			() => false
		);
		if (ok) return;
		await Bun.sleep(100);
	}
	throw new Error('The server did not start.');
}

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'yue2-local-'));
	const { bloodApp, modelsDir } = await bloodSetup(dir);
	const site = join(dir, 'site');
	await mkdir(site);
	await writeFile(join(site, 'index.html'), '<!doctype html><html><head></head>studio</html>');
	const start = (env: Record<string, string>) =>
		Bun.spawn({
			cmd: [process.execPath, join(import.meta.dir, '../src/index.ts')],
			env: {
				...process.env,
				ENGINE: 'blood',
				BLOOD_APP: bloodApp,
				ALLOW_MODELS: 'ftw-4.6b:Q6_K',
				ALLOW_DECODERS: 'rs-x3-v2',
				PREFETCH: '0',
				MODELS_DIR: modelsDir,
				...env
			},
			stdout: 'ignore',
			stderr: 'inherit'
		});
	server = start({
		PORT: String(port),
		LOCAL: '1',
		SERVE_SITE: site,
		// the mock is the WebGPU process's: Blood has none, whatever this says
		ALLOW_MOCK: '1',
		// a browser could never solve it: the owner isn't asked
		POW_BITS: '32',
		RESULTS_DIR: join(dir, 'results')
	});
	shared = start({
		PORT: String(sharedPort),
		LOCAL: '0',
		POW_BITS: '8',
		MAX_DURATION_S: '1',
		TRUST_PROXY: '1',
		RESULTS_DIR: join(dir, 'shared')
	});
	await Promise.all([answers(base), answers(sharedBase)]);
});

afterAll(async () => {
	for (const s of [server, shared]) {
		s.kill();
		await s.exited;
	}
	await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

describe('a person’s own server with the Blood engine', () => {
	test('says what it is, and runs a selection with the files it has', async () => {
		expect(await engine.info()).toMatchObject({
			engine: 'blood',
			local: true,
			emphasis: true,
			mock: false
		});
		expect(await engine.resolve(selection)).toEqual(runs);
		expect(await engine.resolve({ ...selection, model: 'yue2-3b' })).toBeNull();
	});

	test('plans, writes and paints without a proof of work', async () => {
		const plan = await engine.plan(runs, request({ abc: '' }));
		expect(plan.score).toContain('K:C');
		const music = await engine.music({ selection: runs, request: request(), keep: [1, 2] });
		expect(music).toMatchObject({ tokens: [1, 2, 101, 102, 103], kept: 2, lmSeed: 8 });
		const known = new Float32Array(100 * 64).fill(0.5);
		const tokens = Array.from({ length: 100 }, () => 3);
		const window = { from: 20, to: 70, known };
		const part = await engine.render({ selection: runs, request: request(), tokens, window });
		expect(part).toMatchObject({ audioFrom: 0, audioFrames: 95, seed: 7 });
		expect(part.audio).toHaveLength(2 * 95 * 1920);
		// as the engine made it, past full scale and from the first sample on
		expect([part.audio[0], part.audio[95 * 1920]]).toEqual([1.75, -1.5]);
		expect(part.latents).toHaveLength(50 * 64);
		expect([part.latents[0], part.latents.at(-1)]).toEqual([0.5, 0.5]);
		expect(powSeen).toBe(false);
	});

	test('makes the old page’s song too', async () => {
		const on = { onQueue: () => {}, onStart: () => {}, onEvent: () => {} };
		const job = { kind: 'generate' as const, selection: runs, request: request({ abc: '' }) };
		const { result, wav } = await client.run(job, on);
		if (result.kind !== 'generate') throw new Error(result.kind);
		expect(result.result.tokens).toEqual([5, 6]);
		expect(wav!.size).toBe(result.result.wavBytes);
	});

	test('makes a tag stronger, or says that its program is too old to', async () => {
		const emphasis = [{ kind: 'tag' as const, text: 'cello', weight: 1 }];
		const music = (style: string) =>
			engine.music({ selection: runs, request: request({ style }), emphasis });
		expect((await music('folk, cello')).tokens).toEqual([101, 102, 103]);
		const e = await music('old, cello').catch((err: unknown) => err);
		expect((e as Error).message).toContain('older than the server');
	});

	test('takes several jobs at once and a cancel; the others go on', async () => {
		const abort = new AbortController();
		let begun!: () => void;
		const running = new Promise<void>((r) => (begun = r));
		const hang = client
			.music(
				{ selection: runs, request: request({ style: 'hang' }) },
				{ onQueue: () => {}, onStart: () => begun(), onEvent: () => {} },
				abort.signal
			)
			.catch((e: unknown) => e);
		await running;
		// a second job of the same machine waits on the server, not refused
		const places: (number | null)[] = [];
		const next = engine.music(
			{ selection: runs, request: request() },
			{ onQueue: (n) => places.push(n) }
		);
		await Bun.sleep(300);
		abort.abort();
		expect(await hang).toBeInstanceOf(CancelledError);
		expect((await next).tokens).toEqual([101, 102, 103]);
		expect([places[0], places.at(-1)]).toEqual([1, null]);
	});

	test('gives the memory back when the page asks, and takes the next job', async () => {
		await engine.release();
		expect((await engine.music({ selection: runs, request: request() })).kept).toBe(0);
	});

	/** The folders of its jobs, and of sounds that are being taken in. */
	const folders = (where = 'results') => readdir(join(dir, where));

	test('takes a song apart, and keeps nothing of it once the page has it', async () => {
		expect(await engine.info()).toMatchObject({ splitters: ['bs-roformer-sw'], hears: true });
		const before = await folders();
		const audio = Float32Array.from({ length: 96_000 }, (_, i) => Math.sin(i / 50) / 2);
		const seen: SplitProgress[] = [];
		const { stems } = await engine.split({
			audio,
			model: 'bs-roformer-sw',
			onProgress: (p) => seen.push(p)
		});
		expect(stems.map((s) => s.kind)).toEqual([...NATIVE_STEMS]);
		const sum = audio.map((_, i) => stems.reduce((x, s) => x + s.audio[i]!, 0));
		expect(sum.every((x, i) => Math.abs(x - audio[i]!) < 1e-6)).toBe(true);
		expect(seen.at(-1)).toEqual({ stage: 'split', done: 2, total: 2 });
		for (let i = 0; (await folders()).length > before.length && i < 50; i++) await Bun.sleep(20);
		expect((await folders()).sort()).toEqual(before.sort());
	});

	test('a split stops when it is cancelled, and says why it failed', async () => {
		const abort = new AbortController();
		const split = (first: number, onProgress?: (p: SplitProgress) => void) =>
			engine.split({
				audio: Float32Array.of(first, 0),
				model: 'bs-roformer-sw',
				onProgress,
				signal: abort.signal
			});
		const failed = await split(3).catch((e: unknown) => e as Error);
		expect((failed as Error).message).toBe('cannot read [a server path]');
		const stopped = split(2, (p) => p.stage === 'split' && abort.abort());
		expect(await stopped.catch((e: unknown) => e)).toBeInstanceOf(CancelledError);
		expect((await engine.music({ selection: runs, request: request() })).kept).toBe(0);
	});

	test('says how high a sound is, also while it makes a song', async () => {
		const abort = new AbortController();
		let begun!: () => void;
		const running = new Promise<void>((r) => (begun = r));
		const hang = client
			.music(
				{ selection: runs, request: request({ style: 'hang' }) },
				{ onQueue: () => {}, onStart: () => begun(), onEvent: () => {} },
				abort.signal
			)
			.catch((e: unknown) => e);
		await running;
		const { hz, sure } = await client.hear(new Float32Array(600).fill(0.5));
		expect([[...hz], [...sure]]).toEqual([
			[440, 440],
			[0.75, 0.75]
		]);
		abort.abort();
		expect(await hang).toBeInstanceOf(CancelledError);
	});

	test('takes nothing for a sound that isn’t one, and long bodies only for sounds', async () => {
		const before = await folders();
		const send = (path: string, body?: BodyInit) =>
			fetch(`${base}/api/${path}`, { method: 'POST', body });
		const status = async (path: string, body?: BodyInit) => (await send(path, body)).status;
		const split = 'jobs/split?splitter=bs-roformer-sw';
		expect(await status('hear', new Uint8Array(1024))).toBe(200);
		expect(await status(split)).toBe(400);
		expect(await status(split, new Uint8Array(12))).toBe(400);
		expect(await status('hear', new Uint8Array(6))).toBe(400);
		expect(await status('jobs/split?splitter=htdemucs', new Uint8Array(8))).toBe(422);
		expect(await status('jobs/split', new Uint8Array(8))).toBe(422);
		const long = ' '.repeat(1_100_000);
		expect(await status('jobs', long)).toBe(413);
		const parts = new ReadableStream({
			start(c) {
				c.enqueue(new TextEncoder().encode(long));
				c.close();
			}
		});
		expect(await status('jobs', parts)).toBe(413);
		expect(await folders()).toEqual(before);
	});

	test('one for everybody asks for a proof of work, and takes no longer sounds than songs', async () => {
		const visitor = new RemoteClient(sharedBase);
		const on = { onQueue: () => {}, onStart: () => {}, onEvent: () => {} };
		const stems = await visitor.split(new Float32Array(8), 'bs-roformer-sw', on);
		expect(stems).toHaveLength(NATIVE_STEMS.length);
		expect((await visitor.hear(new Float32Array(256))).hz).toHaveLength(1);
		const paths = ['jobs/split?splitter=bs-roformer-sw', 'hear?'];
		for (const path of paths) {
			const send = (proof: string, bytes: number) =>
				fetch(`${sharedBase}/api/${path}&${proof}`, {
					method: 'POST',
					body: new Uint8Array(bytes)
				});
			expect((await send('', 8)).status, path).toBe(403);
			const proof = await proofFrom(sharedBase);
			// 11 s of stereo are 4.2 MB
			const tooLong = await send(proof, 20_000_000);
			expect(tooLong.status, path).toBe(413);
			expect(((await tooLong.json()) as ApiError).error).toContain('longer than this server takes');
			// the same where its length isn't said
			const parts = new ReadableStream({
				start(c) {
					for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(1_000_000));
					c.close();
				}
			});
			const another = await proofFrom(sharedBase);
			const inParts = await fetch(`${sharedBase}/api/${path}&${another}`, {
				method: 'POST',
				body: parts
			});
			expect(inParts.status, path).toBe(413);
			// a proof counts once
			expect((await send(proof, 8)).status, path).toBe(403);
		}
		for (let i = 0; (await folders('shared')).length && i < 50; i++) await Bun.sleep(20);
		expect(await folders('shared')).toEqual([]);
	});

	test('one for everybody takes one sound of a visitor at a time, from its first byte on', async () => {
		// a visitor behind a proxy: this machine itself has no such limit
		const as = { 'X-Forwarded-For': '203.0.113.7' };
		const split = async (body: BodyInit, signal?: AbortSignal) =>
			fetch(`${sharedBase}/api/jobs/split?splitter=bs-roformer-sw&${await proofFrom(sharedBase)}`, {
				method: 'POST',
				headers: as,
				body,
				signal
			});
		const gone = new AbortController();
		const slow = new ReadableStream({
			start: (c) => c.enqueue(new Uint8Array(1024)),
			pull: () => new Promise(() => {})
		});
		const first = split(slow, gone.signal).catch((e: Error) => e.name);
		for (let i = 0; !(await folders('shared')).length && i < 100; i++) await Bun.sleep(20);
		const second = await split(new Uint8Array(8));
		expect(second.status).toBe(429);
		expect(((await second.json()) as ApiError).code).toBe('ip-busy');
		// it breaks off: nothing of it is left, and the next one is taken
		gone.abort();
		expect(await first).toBe('AbortError');
		for (let i = 0; (await folders('shared')).length && i < 100; i++) await Bun.sleep(20);
		expect(await folders('shared')).toEqual([]);
		expect((await split(new Uint8Array(8))).status).toBe(201);
	});

	test('another site’s page gets nothing from it', async () => {
		const evil = { Origin: 'https://evil.example' };
		expect((await fetch(`${base}/api/info`, { headers: evil })).status).toBe(403);
		const post = { method: 'POST', headers: evil, body: '{}' };
		expect((await fetch(`${base}/api/jobs`, post)).status).toBe(403);
		expect((await fetch(`${base}/api/release`, post)).status).toBe(403);
		expect((await fetch(`${base}/api/hear`, post)).status).toBe(403);
		const split = `${base}/api/jobs/split?splitter=bs-roformer-sw`;
		expect((await fetch(split, post)).status).toBe(403);
		// a page of this machine on another port (the dev server) does
		const dev = { Origin: 'http://localhost:5173' };
		const res = await fetch(`${base}/api/info`, { headers: dev });
		expect(res.headers.get('access-control-allow-origin')).toBe(dev.Origin);
	});

	test('answers to its own addresses only: a site may point its name at this machine', async () => {
		// a page asks its own origin without an Origin header, so only the Host tells
		const ask = (path: string, host: string) =>
			fetch(`${base}${path}`, { headers: { Host: `${host}:${port}` } });
		for (const path of ['/', '/index.html', '/healthz', '/api/info', '/api/challenge', '/api/no'])
			expect((await ask(path, 'rebound.example')).status, path).toBe(403);
		// whoever runs it for others finds what to list: its own address, not the asking page's
		const { error } = (await (await ask('/api/info', 'api.example.com')).json()) as ApiError;
		expect(error).toContain(`"api.example.com:${port}"`);
		expect(error).toContain("add this server's own address");
		// a name of the local network can be anybody's on it
		expect((await ask('/api/info', 'somebody-elses.local')).status).toBe(403);
		for (const host of ['localhost', '127.0.0.1', '[::1]'])
			expect(await (await ask('/api/info', host)).json(), host).toMatchObject({ local: true });
		expect((await ask('/', 'localhost')).status).toBe(200);
		expect((await ask('/healthz', 'localhost')).status).toBe(200);
	});

	test('serves the site with its own mark, and the API beside it', async () => {
		const page = await fetch(`${base}/`);
		expect(page.status).toBe(200);
		expect(await page.text()).toContain(`<meta name="${SERVER_META}"`);
		const api = await fetch(`${base}/api/nothing`);
		expect(api.status).toBe(404);
		expect(await api.json()).toMatchObject({ code: 'not-found' });
	});

	test('keeps each job’s files in a folder of its own', async () => {
		const all = await folders();
		expect(all.length).toBeGreaterThan(3);
		expect(all.every((f) => /^[0-9a-f-]{36}$/.test(f))).toBe(true);
		// lyrics and songs are in them, for no other user of this machine to read
		// (Windows has no such modes: a folder there is as open as the one it is in)
		if (process.platform !== 'win32')
			for (const f of all) expect((await stat(join(dir, 'results', f))).mode & 0o077, f).toBe(0);
	});
});
