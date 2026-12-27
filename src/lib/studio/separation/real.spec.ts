// The real network, on the CPU: whether its outputs are the stems the catalog says they are, through
// the code of net.ts and separate.ts. It would not notice a wrong scale or offset of the spectra
// (the network levels its input, and the way back undoes both): catalog.spec.ts does.
//
// It takes the model's file (85 MB) and some seconds, so it runs only when told where the models
// are, in a folder laid out as `?models=` wants it, <repo>/<path>:
//
//   SPLITTER_MODELS=/path/to/mirror bun run test:unit --run src/lib/studio/separation/real.spec.ts
//
// BS-RoFormer SW needs more memory than wasm has (4 GB): only its files are checked.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { SPLITTERS, SPLITTER_IDS } from './catalog';
import { openNet } from './net';
import { separate } from './separate';

const MODELS = process.env.SPLITTER_MODELS ?? '';
const RATE = 48000;

// net.ts as it is, but for where the file comes from and what does the arithmetic
vi.mock('../../yue2/storage', () => ({
	openSource: async (url: string) => {
		const [, repo, path] = /([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/.exec(url)!;
		const bytes = readFileSync(join(MODELS, repo, path));
		return { read: async (at: number, length: number) => bytes.subarray(at, at + length) };
	}
}));
vi.mock('../../engines/onnx/ort', () => ({
	loadOrt: async () => {
		const { InferenceSession, Tensor, env } = await import('onnxruntime-web/wasm');
		env.wasm.numThreads = 1;
		const device = Promise.resolve({ lost: new Promise(() => {}) });
		const create = (bytes: Uint8Array, options: object) =>
			InferenceSession.create(bytes, { ...options, executionProviders: ['wasm'] });
		return { Tensor, env: { webgpu: { device } }, InferenceSession: { create } };
	}
}));

const channel = (n: number, f: (t: number) => number) =>
	Float32Array.from({ length: n }, (_, i) => f(i / RATE));

/** A bass line of plucked notes. */
function bassLine(n: number): Float32Array {
	const notes = [55, 65.4, 49, 73.4];
	return channel(n, (t) => {
		const a = 2 * Math.PI * notes[Math.floor(t / 1.5) % notes.length] * t;
		const level = 0.3 * Math.exp(-3 * (t % 0.5));
		return level * (Math.sin(a) + Math.sin(2 * a) / 2 + Math.sin(3 * a) / 4);
	});
}

/** Kick, snare and hi-hat, 120 to the minute. */
function drumKit(n: number): Float32Array {
	let seed = 1;
	const noise = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 2 ** 31 - 1;
	};
	return channel(n, (t) => {
		const beat = t % 1;
		const sweep = 2 * Math.PI * (45 * beat + 8 * (1 - Math.exp(-30 * beat)));
		const kick = 0.5 * Math.exp(-12 * beat) * Math.sin(sweep);
		const snare = beat < 0.5 ? 0 : 0.4 * Math.exp(-25 * (beat - 0.5)) * noise();
		return kick + snare + 0.1 * Math.exp(-80 * (t % 0.25)) * noise();
	});
}

const energy = (x: Float32Array) => x.reduce((a, v) => a + v * v, 0);
/** How far below `want` the difference is, in dB. */
const match = (want: Float32Array, got: Float32Array) =>
	10 * Math.log10(energy(want) / energy(want.map((x, i) => x - got[i])));

describe.skipIf(!MODELS)('the real networks', () => {
	vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ features: new Set() }) } });
	afterAll(() => vi.unstubAllGlobals());

	it('HTDemucs tells a bass from a drum kit', { timeout: 300_000 }, async () => {
		const model = SPLITTERS.htdemucs;
		const n = 6 * RATE;
		const [bass, drums] = [bassLine(n), drumKit(n)];
		const mix = Float32Array.from({ length: 2 * n }, (_, i) => bass[i % n] + drums[i % n]);
		const net = await openNet(model, () => {});
		const { stems } = await separate(net, model.net, mix.slice());
		await net.release();
		const heard = (kind: string) => stems.find((s) => s.kind === kind)!.audio.subarray(0, n);
		expect(match(bass, heard('bass'))).toBeGreaterThan(20);
		expect(match(drums, heard('drums'))).toBeGreaterThan(12);
		const whole = energy(mix.subarray(0, n));
		expect(energy(heard('vocals')) / whole).toBeLessThan(0.01);
		expect(energy(heard('other')) / whole).toBeLessThan(0.02);
	});

	const files = SPLITTER_IDS.flatMap((id) => {
		const { file, fileF32, net } = SPLITTERS[id];
		return [file, fileF32].flatMap((f) =>
			f && existsSync(join(MODELS, f.repo, f.path)) ? [{ ...f, order: net.order }] : []
		);
	});
	it.runIf(files.length).each(files)('$path is the file the catalog describes', (f) => {
		const bytes = readFileSync(join(MODELS, f.repo, f.path));
		expect(bytes).toHaveLength(f.size);
		expect(createHash('sha256').update(bytes).digest('hex')).toBe(f.sha256);
		// its metadata comes last, and names the outputs in order
		const tail = bytes.subarray(-4096).toString('latin1');
		expect(tail).toContain(`[${f.order.map((kind) => `"${kind}"`).join(', ')}]`);
	});
});
