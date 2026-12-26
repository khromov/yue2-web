// arForwardEach (several tokens of one set in one decode step) on a stand-in device: where its
// rows land, what each is told to attend to, the order of its dispatches, and that its steps of
// 1 to 4 rows are recorded once each and replayed. No kernel runs here: what the rows compute is
// validate.ts guessParity's, on a GPU.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { EACH_MOST } from '../../yue2/guess';
import { WebGpuGgufBackend } from './engine';
import { Gpu } from './gpu';
import { DECODE_CHUNK, GEMV_FAST_MAX, rowWords } from './kernels';
import { Backbone, type ARWeights, type Layer } from './model';
import type { QWeight } from './weights';

class FakeBuffer {
	constructor(
		readonly size: number,
		readonly label: string
	) {}
	destroy() {}
	async mapAsync() {}
	getMappedRange(_offset: number, size: number) {
		return new ArrayBuffer(size);
	}
	unmap() {}
}

/** A stand-in for GPUDevice that keeps what was written to named buffers and what was dispatched. */
class FakeDevice {
	buffers: FakeBuffer[] = [];
	/** The last data written to each buffer, by label. */
	written = new Map<string, Uint32Array>();
	/** Dispatches in order: the kernel's label and its workgroup grid. */
	ran: [string, number, number, number][] = [];
	limits = { minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256 };
	features = new Set<string>();
	queue = {
		submit: () => {},
		writeBuffer: (b: FakeBuffer, _o: number, data: Uint8Array) => {
			const bytes = data.slice();
			this.written.set(b.label, new Uint32Array(bytes.buffer, 0, bytes.byteLength >> 2));
		},
		onSubmittedWorkDone: async () => {}
	};
	createBuffer(d: GPUBufferDescriptor) {
		const b = new FakeBuffer(d.size, d.label ?? '');
		this.buffers.push(b);
		return b;
	}
	createShaderModule() {
		return {};
	}
	createBindGroupLayout() {
		return {};
	}
	createPipelineLayout() {
		return {};
	}
	createComputePipeline(d: GPUComputePipelineDescriptor) {
		return { label: d.label, getBindGroupLayout: () => ({}) };
	}
	createBindGroup() {
		return {};
	}
	createCommandEncoder() {
		let label = '';
		const pass = {
			setPipeline: (p: { label: string }) => (label = p.label),
			setBindGroup() {},
			dispatchWorkgroups: (x: number, y: number, z: number) => this.ran.push([label, x, y, z]),
			end() {}
		};
		return { beginComputePass: () => pass, copyBufferToBuffer() {}, finish: () => ({}) };
	}
	pushErrorScope() {}
	async popErrorScope() {
		return null;
	}
	named(label: string) {
		return this.buffers.filter((b) => b.label === label);
	}
}

const LAYERS = 2;
const VOCAB = 1024;
const ROWS = 512;

/** An engine on the stand-in device with a music tower of two layers (buffers of no contents). */
async function engine() {
	const device = new FakeDevice();
	const gpu = new Gpu();
	gpu.device = device as unknown as GPUDevice;
	gpu.info = {
		adapter: 'stand-in',
		vendor: '',
		architecture: '',
		features: [],
		limits: {
			maxBufferSize: 2 ** 30,
			maxStorageBufferBindingSize: 2 ** 27,
			maxComputeWorkgroupStorageSize: 32768,
			maxComputeWorkgroupsPerDimension: 65535
		},
		f16: false,
		subgroups: false,
		subgroupMin: 0,
		subgroupMax: 0,
		subgroupLinear: 0
	};
	const be = new WebGpuGgufBackend();
	be.gpu = gpu;
	const lm = (be.lm = new Backbone(gpu));
	lm.cfg = {
		layers: LAYERS,
		hidden: 2048,
		ffn: 6144,
		heads: 16,
		kvHeads: 8,
		headDim: 128,
		vocab: VOCAB,
		ropeTheta: 1e6,
		eps: 1e-6,
		latentDim: 64
	};
	// fast mode as a device has it once its self-test ran
	lm.fastReady = true;
	const vec = () => gpu.buffer(2048 * 4, 'norm');
	const mat = (N: number, K: number): QWeight => ({
		fmt: 'f32',
		K,
		N,
		rw: rowWords('f32', K),
		parts: [{ buf: gpu.buffer(64, 'weight'), row0: 0, rows: N }]
	});
	const layer = (): Layer => ({
		inNorm: vec(),
		postNorm: vec(),
		qkv: mat(4096, 2048),
		qNorm: vec(),
		kNorm: vec(),
		o: mat(2048, 2048),
		gateUp: mat(12288, 2048),
		down: mat(2048, 6144)
	});
	const ar: ARWeights = {
		embed: mat(VOCAB, 2048),
		head: mat(VOCAB, 2048),
		norm: vec(),
		layers: Array.from({ length: LAYERS }, layer)
	};
	lm.ar = ar;
	await be.kvConfigure(2, ROWS);
	return { be, lm, device };
}

beforeAll(() => {
	vi.stubGlobal('GPUBuffer', FakeBuffer);
	vi.stubGlobal('GPUBufferUsage', {
		MAP_READ: 1,
		COPY_SRC: 4,
		COPY_DST: 8,
		UNIFORM: 64,
		STORAGE: 128,
		QUERY_RESOLVE: 512
	});
	vi.stubGlobal('GPUMapMode', { READ: 1 });
	vi.stubGlobal('GPUShaderStage', { COMPUTE: 4 });
});
afterAll(() => {
	vi.unstubAllGlobals();
});

const ids = (n: number) => Int32Array.from({ length: n }, (_, i) => 100 + i);

describe('arForwardEach', () => {
	it('reads as many rows as the fast matrix-vector kernel takes', () => {
		expect(EACH_MOST).toBe(GEMV_FAST_MAX);
	});

	it('lands its tokens in the rows after the set, each attending up to its own row', async () => {
		const { be, lm, device } = await engine();
		lm.kv.lens[1] = 40;
		const out = await be.arForwardEach(1, Int32Array.of(7, 8, 9), 0, 300);
		expect(out.length).toBe(3 * 300);
		expect(be.kvLength(1)).toBe(43);
		expect(be.kvLength(0)).toBe(0);
		// Info: (the set's base, the token's row); decode attention reads keys 0 .. that row
		const base = lm.kv.base(1);
		expect(Array.from(device.written.get('info')!.subarray(0, 6))).toEqual([
			base,
			40,
			base,
			41,
			base,
			42
		]);
		expect(Array.from(device.written.get('ids')!.subarray(0, 3))).toEqual([7, 8, 9]);
		// no logits wanted: nothing read back, the rows are there all the same
		expect((await be.arForwardEach(1, Int32Array.of(5, 6), 0, 0)).length).toBe(0);
		expect(be.kvLength(1)).toBe(45);
	});

	it('writes every K and V row of a layer before any of its rows attends', async () => {
		const { be, lm, device } = await engine();
		lm.kv.lens[0] = 200;
		for (const replayed of [false, true]) {
			device.ran.length = 0;
			lm.kv.lens[0] = 200;
			await be.arForwardEach(0, ids(4), 0, 300);
			const order = device.ran.filter(([l]) => /^(qknorm_rope|attn_decode|attn_combine)$/.test(l));
			// rows 200 .. 203: two chunks of keys; a layer is QK-norm + RoPE (it writes the cache),
			// then decode attention over the cache, then its chunks combined
			const chunks = Math.ceil(204 / DECODE_CHUNK);
			const layer = [
				['qknorm_rope', 32, 4, 1],
				['attn_decode', chunks, 8, 4],
				['attn_combine', 16, 4, 1]
			];
			expect(order).toEqual(Array.from({ length: LAYERS }, () => layer).flat());
			expect(lm.graphStats).toEqual({ recorded: 1, replayed: replayed ? 2 : 1 });
		}
	});

	it('records a step of each row count once and replays it, across decode chunks', async () => {
		const { be, lm, device } = await engine();
		const step = async (len: number, n: number, rows = 300) => {
			lm.kv.lens[0] = len;
			await be.arForwardEach(0, ids(n), 0, rows);
		};
		// a first chunk of keys, then (from row 128 on) two
		for (let round = 0; round < 3; round++) for (const n of [1, 2, 3, 4]) await step(100, n);
		expect(lm.graphStats).toEqual({ recorded: 4, replayed: 12 });
		for (let round = 0; round < 3; round++) for (const n of [4, 3, 2, 1]) await step(140, n);
		expect(lm.graphStats).toEqual({ recorded: 8, replayed: 24 });
		// near the boundary both chunk counts are in use: none of them was dropped for another
		for (const n of [1, 2, 3, 4]) {
			await step(100, n);
			await step(140, n);
		}
		// a one-set step of arForwardBatch is the step of one row
		lm.kv.lens[0] = 100;
		await be.arForwardBatch(Int32Array.of(5), Int32Array.of(0), 0, 300);
		expect(lm.graphStats).toEqual({ recorded: 8, replayed: 33 });
		// the sealing forward (no logits) is one more recording: only the one unused the longest
		// (one row over two chunks) makes room for it
		await step(140, 2, 0);
		expect(lm.graphStats.recorded).toBe(9);
		for (const n of [2, 3, 4]) await step(140, n);
		for (const n of [1, 2, 3, 4]) await step(100, n);
		expect(lm.graphStats.recorded).toBe(9);
		await step(140, 1);
		expect(lm.graphStats.recorded).toBe(10);
		// the scratch buffers were made once, for the most rows and the cache's capacity
		for (const name of ['part', 'logits', 'h', 'qkv', 'ids', 'info', 'rope'])
			expect(device.named(name).length, name).toBe(1);
		expect(device.named('part')[0].size).toBeGreaterThanOrEqual(
			GEMV_FAST_MAX * 16 * Math.ceil(ROWS / DECODE_CHUNK) * 130 * 4
		);
	});

	it('refuses what it cannot take, and leaves the set as it was', async () => {
		const { be, lm } = await engine();
		lm.kv.lens[0] = ROWS - 2;
		await expect(be.arForwardEach(0, ids(3), 0, 300)).rejects.toThrow(
			`KV set 0 overflows: ${ROWS - 2} + 3 > ${ROWS} rows`
		);
		await expect(be.arForwardEach(0, ids(9), 0, 300)).rejects.toThrow('9 tokens');
		await expect(be.arForwardEach(0, new Int32Array(0), 0, 300)).rejects.toThrow('0 tokens');
		await expect(be.arForwardEach(2, ids(1), 0, 300)).rejects.toThrow('no KV set 2');
		await expect(be.arForwardEach(0, Int32Array.of(VOCAB), 0, 300)).rejects.toThrow(
			'outside the vocabulary'
		);
		await expect(be.arForwardEach(0, ids(1), 0, VOCAB + 1)).rejects.toThrow(
			'outside the vocabulary'
		);
		expect(be.kvLength(0)).toBe(ROWS - 2);
		await be.arForwardEach(0, ids(2), 0, 300);
		expect(be.kvLength(0)).toBe(ROWS);
	});

	it('keeps a set of arForwardBatch to one token a step', async () => {
		const { be } = await engine();
		await expect(
			be.arForwardBatch(Int32Array.of(5, 6), Int32Array.of(0, 0), 0, 300)
		).rejects.toThrow('set 0 appears twice');
	});
});
