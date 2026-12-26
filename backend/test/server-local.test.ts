// A person's own server end to end (LOCAL=1), with the Blood engine's stand-in (stub-blood.ts) and
// a small site beside the API, driven by the studio's own engine (src/lib/studio/engine/remote.ts).

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RemoteClient, SERVER_META } from '../../src/lib/remote/client';
import type { ApiError, Challenge } from '../../src/lib/remote/protocol';
import { ServerEngine } from '../../src/lib/studio/engine/remote';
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
let dir: string;
let powSeen = false;
/** The page's client; it notes whether it was ever asked for a real proof of work. */
const client = new RemoteClient(base, async (input, init) => {
	const res = await fetch(input, init);
	if (input.endsWith('/challenge')) powSeen ||= ((await res.clone().json()) as Challenge).bits > 0;
	return res;
});
const engine = new ServerEngine(client);

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'yue2-local-'));
	const { bloodApp, modelsDir } = await bloodSetup(dir);
	const site = join(dir, 'site');
	await mkdir(site);
	await writeFile(join(site, 'index.html'), '<!doctype html><html><head></head>studio</html>');
	server = Bun.spawn({
		cmd: [process.execPath, join(import.meta.dir, '../src/index.ts')],
		env: {
			...process.env,
			PORT: String(port),
			LOCAL: '1',
			ENGINE: 'blood',
			BLOOD_APP: bloodApp,
			SERVE_SITE: site,
			// the mock is the WebGPU process's: Blood has none, whatever this says
			ALLOW_MOCK: '1',
			ALLOW_MODELS: 'ftw-4.6b:Q6_K',
			ALLOW_DECODERS: 'rs-x3-v2',
			PREFETCH: '0',
			// a browser could never solve it: the owner isn't asked
			POW_BITS: '32',
			MODELS_DIR: modelsDir,
			RESULTS_DIR: join(dir, 'results')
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

	test('another site’s page gets nothing from it', async () => {
		const evil = { Origin: 'https://evil.example' };
		expect((await fetch(`${base}/api/info`, { headers: evil })).status).toBe(403);
		const post = { method: 'POST', headers: evil, body: '{}' };
		expect((await fetch(`${base}/api/jobs`, post)).status).toBe(403);
		expect((await fetch(`${base}/api/release`, post)).status).toBe(403);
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
		const folders = await readdir(join(dir, 'results'));
		expect(folders.length).toBeGreaterThan(3);
		expect(folders.every((f) => /^[0-9a-f-]{36}$/.test(f))).toBe(true);
		// lyrics and songs are in them, for no other user of this machine to read
		// (Windows has no such modes: a folder there is as open as the one it is in)
		if (process.platform !== 'win32')
			for (const f of folders)
				expect((await stat(join(dir, 'results', f))).mode & 0o077, f).toBe(0);
	});
});
