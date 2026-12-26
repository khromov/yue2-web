import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PinnedFile } from '../pinned-file';
import { SPLITTERS, type SplitterModel } from './catalog';
import { openNet, type SplitProgress } from './net';

/** onnxruntime, the GPU and the browser's storage, as far as net.ts sees them. */
interface Rig {
	files: Record<string, Uint8Array>;
	dropped: string[];
	loaded: Uint8Array[];
	fed: Record<string, { dims: number[] }>[];
	/** Settles when the device is lost. */
	lost: Promise<void>;
	roundTrip: () => Promise<void>;
}
const rig = vi.hoisted(() => ({}) as Rig);

vi.mock('../../yue2/storage', () => ({
	cacheKey: async (url: string) => url,
	deleteCached: async (key: string) => void rig.dropped.push(key),
	openSource: async (url: string) => {
		const bytes = rig.files[url.slice(url.lastIndexOf('/') + 1)];
		return { read: async (at: number, length: number) => bytes.slice(at, at + length) };
	}
}));

vi.mock('../../engines/onnx/ort', () => ({
	loadOrt: async () => ({
		env: {
			webgpu: {
				device: Promise.resolve({
					lost: rig.lost,
					queue: { onSubmittedWorkDone: () => rig.roundTrip() }
				})
			}
		},
		Tensor: class {
			constructor(
				readonly type: string,
				readonly data: Float32Array,
				readonly dims: number[]
			) {}
		},
		InferenceSession: {
			create: async (bytes: Uint8Array) => {
				rig.loaded.push(bytes);
				return {
					run: async (feeds: Record<string, { dims: number[] }>) => {
						rig.fed.push(feeds);
						const out = (level: number) => ({ data: new Float32Array(4).fill(level) });
						return { out_spec_real: out(1), out_spec_imag: out(2), out_wave: out(3) };
					},
					release: async () => {}
				};
			}
		}
	})
}));

function file(path: string, content: string): PinnedFile {
	const bytes = new TextEncoder().encode(content);
	rig.files[path] = bytes;
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	return { repo: 'a/b', revision: 'c', path, size: bytes.length, sha256 };
}

const gpu = (...features: string[]) =>
	vi.stubGlobal('navigator', {
		gpu: { requestAdapter: async () => ({ features: new Set(features) }) }
	});

describe('openNet', () => {
	let model: SplitterModel;
	let lose: () => void;

	beforeEach(() => {
		const lost = new Promise<void>((resolve) => (lose = resolve));
		const roundTrip = async () => {};
		Object.assign(rig, { files: {}, dropped: [], loaded: [], fed: [], lost, roundTrip });
		const files = { file: file('half.onnx', 'half'), fileF32: file('full.onnx', 'full floats') };
		model = { ...SPLITTERS['bs-roformer-sw'], ...files };
		gpu('shader-f16');
	});
	afterEach(() => vi.unstubAllGlobals());

	it('takes the file this GPU can run', async () => {
		await openNet(model, () => {});
		gpu();
		await openNet(model, () => {});
		await openNet({ ...model, fileF32: null }, () => {});
		expect(rig.loaded.map((b) => new TextDecoder().decode(b))).toEqual([
			'half',
			'full floats',
			'half'
		]);
	});

	it('refuses a damaged file and drops it, so that the next try fetches it anew', async () => {
		rig.files['half.onnx'] = new TextEncoder().encode('hall');
		const seen: SplitProgress[] = [];
		await expect(openNet(model, (p) => seen.push(p))).rejects.toThrow(/half\.onnx is damaged/);
		expect(rig.dropped).toEqual([expect.stringMatching(/half\.onnx$/)]);
		expect(rig.loaded).toHaveLength(0);
		expect(seen.some((p) => p.stage === 'load')).toBe(false);
	});

	it('says that WebGPU is missing before it downloads anything', async () => {
		vi.stubGlobal('navigator', {});
		const seen: SplitProgress[] = [];
		await expect(openNet(model, (p) => seen.push(p))).rejects.toThrow(/WebGPU/);
		expect(seen).toEqual([]);
	});

	it('gives the samples to a network that has a waveform branch, and only to one', async () => {
		const input = { re: new Float32Array(1), im: new Float32Array(1), audio: new Float32Array(1) };
		const plain = await (await openNet(model, () => {})).run(input);
		const { net } = SPLITTERS.htdemucs;
		const both = await (await openNet({ ...model, net }, () => {})).run(input);
		expect(Object.keys(rig.fed[0])).toEqual(['spec_real', 'spec_imag']);
		expect(rig.fed[1].audio.dims).toEqual([1, 2, 343980]);
		expect(rig.fed[1].spec_real.dims).toEqual([1, 2, 2048, 336]);
		expect([plain.re[0], plain.im[0], plain.wave]).toEqual([1, 2, null]);
		expect(both.wave?.[0]).toBe(3);
	});

	it('knows when the GPU has gone, heard of or not', async () => {
		const net = await openNet(model, () => {});
		expect(await net.alive()).toBe(true);
		// the round trip is what brings the news
		rig.roundTrip = async () => {
			lose();
			throw new Error('gone');
		};
		expect(await net.alive()).toBe(false);
		// and is not waited for once it is known
		rig.roundTrip = () => new Promise(() => {});
		expect(await net.alive()).toBe(false);
	});
});
