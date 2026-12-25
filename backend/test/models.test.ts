// Fetching model files into MODELS_DIR (fetch-models.ts, the server's prefetch) from a local
// mirror with Range support: a new file, one already there, a partial one resumed, a missing one.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { HFFile } from '../../src/lib/yue2/models';
import { config } from '../src/config';
import { fetchModels, modelFiles, useModelsDir } from '../src/models';

const bytes = (n: number, seed: number) =>
	Uint8Array.from({ length: n }, (_, i) => (i * seed) & 255);
const FILES: Record<string, Uint8Array<ArrayBuffer>> = {
	'test/repo/a.bin': bytes(300_000, 7),
	'test/repo/sub/b.bin': bytes(200_000, 13)
};
const file = (path: string, size: number): HFFile => ({
	repo: 'test/repo',
	revision: 'x',
	path,
	size
});

let dir: string;
let mirror: Bun.Server<undefined>;
const ranges: string[] = [];

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'yue2-models-'));
	mirror = Bun.serve({
		port: 0,
		fetch(req) {
			const path = decodeURIComponent(new URL(req.url).pathname.slice(1));
			const data = FILES[path];
			if (!data) return new Response('no', { status: 404 });
			const range = req.headers.get('range') ?? '';
			ranges.push(`${path} ${range}`);
			const m = range.match(/^bytes=(\d+)-(\d*)$/);
			if (!m) return new Response(data);
			const from = Number(m[1]);
			const to = m[2] ? Number(m[2]) : data.length - 1;
			return new Response(data.slice(from, to + 1), {
				status: 206,
				headers: { 'Content-Range': `bytes ${from}-${to}/${data.length}` }
			});
		}
	});
	useModelsDir({ ...config, modelsDir: dir, modelsBase: `http://127.0.0.1:${mirror.port}` });
});

afterAll(async () => {
	await mirror.stop(true);
	await rm(dir, { recursive: true, force: true });
});

describe('fetchModels', () => {
	test('downloads a file into <repo>/<path>, then finds it there', async () => {
		const lines: string[] = [];
		const a = file('a.bin', 300_000);
		expect(await fetchModels([a], (m) => lines.push(m))).toEqual([]);
		expect(lines.at(-1)).toMatch(/^a\.bin: done/);
		const got = new Uint8Array(await Bun.file(join(dir, 'test/repo/a.bin')).arrayBuffer());
		expect(got).toEqual(FILES['test/repo/a.bin']!);
		expect(await Bun.file(join(dir, 'test/repo/a.bin.partial')).exists()).toBe(false);

		ranges.length = 0;
		lines.length = 0;
		expect(await fetchModels([a], (m) => lines.push(m))).toEqual([]);
		expect(lines).toEqual(['a.bin: already here (0.00 GB)']);
		expect(ranges).toEqual([]);
	});

	test('resumes a partial download from the bytes on disk', async () => {
		const path = join(dir, 'test/repo/sub/b.bin');
		await mkdir(dirname(path), { recursive: true });
		await Bun.write(path, FILES['test/repo/sub/b.bin']!.slice(0, 120_000));
		await Bun.write(path + '.partial', '');
		ranges.length = 0;
		expect(await fetchModels([file('sub/b.bin', 200_000)], () => {})).toEqual([]);
		expect(ranges).toEqual(['test/repo/sub/b.bin bytes=120000-199999']);
		expect(new Uint8Array(await Bun.file(path).arrayBuffer())).toEqual(
			FILES['test/repo/sub/b.bin']!
		);
	});

	test('reports a file it cannot get, and goes on with the others', async () => {
		const lines: string[] = [];
		const missing = file('missing.bin', 10);
		const failed = await fetchModels([missing, file('a.bin', 300_000)], (m) => lines.push(m));
		expect(failed).toEqual([missing]);
		expect(lines[0]).toMatch(/^missing\.bin: FAILED \(HTTP 404/);
		expect(lines[1]).toMatch(/^a\.bin: already here/);
	});
});

describe('modelFiles', () => {
	test('lists the tokenizer, the allowed weights and decoders, each once', () => {
		const files = modelFiles({
			models: { 'ftw-4.6b': ['Q6_K', 'Q6_K'], 'yue2-3b': ['Q6_K'] },
			decoders: ['rs-x3-v1', 'map-vae', 'rs-256']
		});
		expect(files.map((f) => f.path)).toEqual([
			'qwen.tiktoken',
			'YuE2-RS-FTW-4.6B-Q6_K.gguf',
			'YuE2-3B-Q6_K.gguf',
			'VAE-RS/YuE2-VAE-RS-x3_v1-F32.gguf',
			'YuE2-Vae-F32.gguf',
			'VAE-RS/YuE2-VAE-RS-D256_v1_60K.safetensors',
			'VAE-RS/YuE2-VAE-RS-U1_v1_165K.safetensors'
		]);
	});
});
