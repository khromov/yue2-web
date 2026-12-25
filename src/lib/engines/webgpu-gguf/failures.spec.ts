// What the engine does when the GPU fails under it, on a stand-in device: nothing it keeps for
// reuse outlives the failure, no promise is left to reject unobserved, and the error says what
// happened.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebGpuGgufBackend } from './engine';
import { enableFastMode, fastSummary } from './fastcheck';
import { GGML, type GGUFFile } from './gguf';
import { Gpu, gpuErrorText, p } from './gpu';
import { Backbone, type NARWeights } from './model';
import { VaeRunner, type VaeWeights } from './vae';
import { WeightLoader } from './weights';

class FakeBuffer {
	destroyed = false;
	constructor(
		private device: FakeDevice,
		readonly size: number,
		readonly label: string
	) {}
	destroy() {
		this.destroyed = true;
	}
	async mapAsync() {
		this.device.onMap?.();
		if (this.device.mapError) throw this.device.mapError;
	}
	getMappedRange(_offset: number, size: number) {
		return new ArrayBuffer(size);
	}
	unmap() {}
}

/** A stand-in for GPUDevice: it remembers its buffers, and a test decides what its promises do. */
class FakeDevice {
	buffers: FakeBuffer[] = [];
	limits = { minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256 };
	features = new Set<string>();
	/** mapAsync rejects with this. */
	mapError: Error | null = null;
	/** Runs when a mapping starts (something that happens while it is awaited). */
	onMap: (() => void) | null = null;
	/** What the next popErrorScope calls resolve with. */
	scopeErrors: (GPUError | null)[] = [];
	/** Work-done promises wait for release() while this is set. */
	held: (() => void)[] | null = null;
	queue = {
		submit: () => {},
		writeBuffer: () => {},
		onSubmittedWorkDone: () =>
			new Promise<void>((resolve) => (this.held ? this.held.push(resolve) : resolve()))
	};
	createBuffer(d: GPUBufferDescriptor) {
		const b = new FakeBuffer(this, d.size, d.label ?? '');
		this.buffers.push(b);
		return b;
	}
	createShaderModule() {
		return {};
	}
	createComputePipeline() {
		return { getBindGroupLayout: () => ({}) };
	}
	createBindGroup() {
		return {};
	}
	createCommandEncoder() {
		const pass = { setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
		return { beginComputePass: () => pass, copyBufferToBuffer() {}, finish: () => ({}) };
	}
	pushErrorScope() {}
	async popErrorScope() {
		return this.scopeErrors.shift() ?? null;
	}
	hold() {
		this.held = [];
	}
	release() {
		const waiting = this.held ?? [];
		this.held = null;
		for (const resolve of waiting) resolve();
	}
	named(label: string) {
		return this.buffers.filter((b) => b.label === label);
	}
}

class FakeOutOfMemoryError {
	constructor(readonly message: string) {}
}

function runtime() {
	const device = new FakeDevice();
	const gpu = new Gpu();
	gpu.device = device as unknown as GPUDevice;
	gpu.info = {
		adapter: 'stand-in',
		// a GPU with fast kernels to test (fastprofile.ts)
		vendor: 'apple',
		architecture: 'metal-3',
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
	return { gpu, device };
}

/** Let everything already settled run, and Node report a rejection nobody observed. */
const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);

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
	vi.stubGlobal('GPUOutOfMemoryError', FakeOutOfMemoryError);
});
beforeEach(() => {
	unhandled.length = 0;
	process.on('unhandledRejection', onUnhandled);
});
afterEach(() => {
	process.off('unhandledRejection', onUnhandled);
	// a spy of a failed test does not outlive it
	vi.restoreAllMocks();
});
afterAll(() => {
	vi.unstubAllGlobals();
});

describe('Gpu.read', () => {
	it('does not keep its buffer after a failure (one the device could not create stays invalid)', async () => {
		const { gpu, device } = runtime();
		const src = gpu.buffer(64, 'src');
		device.mapError = new Error('[Invalid Buffer "readback"] is invalid');
		await expect(gpu.read(src, 0, 16)).rejects.toThrow('[Invalid Buffer "readback"] is invalid');
		expect(device.named('readback').map((b) => b.destroyed)).toEqual([true]);
		device.mapError = null;
		expect((await gpu.read(src, 0, 16)).byteLength).toBe(16);
		// a read that worked keeps it for the next
		await gpu.read(src, 0, 16);
		expect(device.named('readback').map((b) => b.destroyed)).toEqual([true, false]);
	});

	it('reports the cause it knows when the browser refuses the mapping', async () => {
		const { gpu, device } = runtime();
		const src = gpu.buffer(64, 'src');
		const refusal = new Error("Failed to execute 'mapAsync' on 'GPUBuffer'");
		device.mapError = refusal;
		// an error recorded before the mapping was refused
		gpu.error = 'the GPU is out of memory (Buffer allocation failed)';
		const failure = await gpu.read(src, 0, 16).catch((e: Error) => e);
		expect(failure).toBeInstanceOf(Error);
		expect((failure as Error).message).toBe(
			'WebGPU error: the GPU is out of memory (Buffer allocation failed)'
		);
		// the browser's own words stay attached
		expect((failure as Error).cause).toBe(refusal);
		expect(gpu.error).toBeNull();
		// the device lost while the mapping was awaited
		device.onMap = () => (gpu.lost = 'A valid external Instance reference no longer exists.');
		await expect(gpu.read(src, 0, 16)).rejects.toThrow(
			'WebGPU device lost: A valid external Instance reference no longer exists.'
		);
	});
});

describe('Gpu.sync', () => {
	it('names a lost device when the browser rejects the wait', async () => {
		const { gpu, device } = runtime();
		device.queue.onSubmittedWorkDone = () => {
			gpu.lost = 'A valid external Instance reference no longer exists.';
			return Promise.reject(new Error('A valid external Instance reference no longer exists.'));
		};
		await expect(gpu.sync()).rejects.toThrow(
			'WebGPU device lost: A valid external Instance reference no longer exists.'
		);
	});
});

describe('Gpu.discard', () => {
	const KERNEL = 'a kernel';

	it('keeps no uniform buffer for reuse: not the pooled, the queued or the submitted ones', async () => {
		const { gpu, device } = runtime();
		const x = gpu.buffer(64, 'x');
		const y = gpu.buffer(64, 'y');
		const uniforms = () => device.named('uniforms').map((b) => b.destroyed);
		const pass = () => {
			gpu.dispatch(KERNEL, [x], p(1, 2), 1);
			gpu.submit();
		};
		// submitted, its work not done yet when the error path runs
		device.hold();
		pass();
		gpu.discard();
		// still read by the submitted work: destroyed only once it is done
		expect(uniforms()).toEqual([false]);
		device.release();
		await turn();
		expect(uniforms()).toEqual([true]);
		// pooled after its submit, taken again by the next pass
		pass();
		await turn();
		pass();
		await turn();
		expect(uniforms()).toEqual([true, false]);
		gpu.discard();
		expect(uniforms()).toEqual([true, true]);
		// queued (flushed by the copy), never submitted
		gpu.dispatch(KERNEL, [x], p(1, 2), 1);
		gpu.copy(x, 0, y, 0, 16);
		expect(uniforms()).toEqual([true, true, false]);
		gpu.discard();
		expect(uniforms()).toEqual([true, true, true]);
		expect(gpu.queued).toBe(false);
	});
});

describe('WebGPU errors in words', () => {
	it('names an out-of-memory error, and leaves the others as the browser wrote them', async () => {
		const oom: GPUError = new FakeOutOfMemoryError('Buffer allocation failed');
		expect(gpuErrorText(oom)).toBe('the GPU is out of memory (Buffer allocation failed)');
		expect(gpuErrorText(new FakeOutOfMemoryError(''))).toBe('the GPU is out of memory');
		expect(gpuErrorText({ message: 'Binding size is too large' })).toBe(
			'Binding size is too large'
		);
		// an allocation inside error scopes (the KV cache, the decoder's tiles)
		const { gpu, device } = runtime();
		device.scopeErrors = [null, oom];
		await expect(gpu.scoped('Allocating the KV cache', () => 1)).rejects.toThrow(
			'Allocating the KV cache: the GPU is out of memory (Buffer allocation failed)'
		);
	});
});

describe('a failed call of the backend', () => {
	it('drops the scratch buffers: the next pass makes them anew', async () => {
		const be = new WebGpuGgufBackend();
		const { gpu } = runtime();
		be.gpu = gpu;
		be.lm = new Backbone(gpu);
		be.lm.cfg = {
			layers: 1,
			hidden: 2048,
			ffn: 6144,
			heads: 16,
			kvHeads: 8,
			headDim: 128,
			vocab: 1024,
			ropeTheta: 1e6,
			eps: 1e-6,
			latentDim: 64
		};
		be.lm.nar = {} as NARWeights;
		await be.kvConfigure(1, 16);
		const gu = be.lm.buf('gu', 1024) as unknown as FakeBuffer;
		// the set holds no rows: the pass refuses its prefix
		await expect(be.narVelocity(new Float32Array(64), 1, 1, 0, 0.5)).rejects.toThrow(
			'NAR prefix 1 exceeds what KV set 0 holds (0)'
		);
		expect(gu.destroyed).toBe(true);
		expect(be.lm.buf('gu', 1024)).not.toBe(gu);
	});
});

describe('enableFastMode', () => {
	it('reports a device lost during the self-test as that, wherever the test stopped', async () => {
		const lost = 'A valid external Instance reference no longer exists.';
		const { gpu } = runtime();
		gpu.info.adapter = 'stand-in, lost in the self-test';
		// the loss fails the test's next allocation, not only a readback it awaits
		const probe = async () => {
			gpu.lost = lost;
			gpu.buffer(16, 'probe');
		};
		await expect(enableFastMode(new Backbone(gpu), probe)).rejects.toThrow(
			`The GPU stopped while fast mode tested its kernels (${lost})`
		);
		// the next engine on that GPU keeps the exact kernels
		const next = runtime().gpu;
		next.info.adapter = gpu.info.adapter;
		const lm = new Backbone(next);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await enableFastMode(lm, async () => {});
		warn.mockRestore();
		expect(lm.fastFor('gemm')).toBe(false);
	});

	it('tests nothing on a GPU without fast kernels, and runs none there', async () => {
		const { gpu } = runtime();
		Object.assign(gpu.info, { vendor: 'nvidia', architecture: 'lovelace' });
		const lm = new Backbone(gpu);
		await enableFastMode(lm, () => Promise.reject(new Error('probed')));
		expect(lm.fastReady).toBe(true);
		for (const f of ['flash', 'decode', 'gemv', 'gemm'] as const) expect(lm.fastFor(f)).toBe(false);
		// nothing failed, and the server's self-test (backend/src/selftest.ts) must not say they run
		expect(lm.fastBroken.size).toBe(0);
		expect(fastSummary(lm)).toMatch(/^none on this GPU/);
	});

	it('sums up the kernels a timed GPU runs and the ones that failed there', () => {
		const lm = new Backbone(runtime().gpu);
		lm.fastReady = true;
		expect(fastSummary(lm)).toContain('flash');
		expect(fastSummary(lm)).not.toContain('off for');
		lm.fastBroken.add('gemm');
		expect(fastSummary(lm)).toContain('off for gemm,');
	});

	it('leaves the test undone after a failure that did not stop the GPU: it runs again', async () => {
		const { gpu } = runtime();
		gpu.info.adapter = 'stand-in, a self-test that throws';
		const lm = new Backbone(gpu);
		let probes = 0;
		const failing = async () => {
			probes++;
			// the self-test's first allocation fails, once it has begun (and counted itself ready)
			gpu.buffer = () => {
				throw new Error('a stand-in failure');
			};
		};
		await expect(enableFastMode(lm, failing)).rejects.toThrow('a stand-in failure');
		// the exact kernels meanwhile, and no crash remembered for the GPU
		expect(lm.fastReady).toBe(false);
		expect(lm.fastFor('gemm')).toBe(false);
		await expect(enableFastMode(lm, failing)).rejects.toThrow('a stand-in failure');
		expect(probes).toBe(2);
	});
});

describe('WeightLoader', () => {
	/** Six rows of Q8_0, two a part: three pieces, each read one piece ahead of its repack. */
	const K = 32;
	const ROW = 34;
	const file: GGUFFile = {
		version: 3,
		metadata: new Map(),
		tensors: new Map([
			[
				'w',
				{ name: 'w', dims: [K, 6], type: GGML.Q8_0, offset: 0, bytes: 6 * ROW, elements: 6 * K }
			]
		]),
		dataOffset: 0,
		alignment: 32
	};

	it.each([
		['a read error', false],
		['an abort', true]
	])(
		'a read ahead that fails while a repack is awaited (%s) is not an unhandled rejection',
		async (_what, abort) => {
			const { gpu, device } = runtime();
			gpu.bindingLimit = 2 * 9 * 4; // two rows of 9 words
			const ac = new AbortController();
			let reads = 0;
			const src = {
				size: 6 * ROW,
				read: async (_offset: number, length: number) => {
					// the second read is out while the first piece is repacked
					if (++reads === 2) {
						if (!abort) throw new Error('Short read');
						ac.abort();
					}
					return new Uint8Array(length);
				}
			};
			const ld = new WeightLoader(gpu, src, file, () => {}, ac.signal);
			device.hold();
			const load = ld.matrix(['w'], 'w');
			const failed = expect(load).rejects.toThrow(abort ? 'aborted' : 'Short read');
			try {
				await turn();
				expect(reads).toBe(2);
				expect(unhandled).toEqual([]);
			} finally {
				// settled whatever the checks above found: no load left held for the next test
				device.release();
				await failed;
			}
			expect(unhandled).toEqual([]);
		}
	);
});

describe('VaeRunner.decode', () => {
	/** A tiny decoder: 64 -> 32 channels, upsampling 8 * 8 * 6 * 5 = 1920, one unit a block. */
	function decoder(gpu: Gpu): VaeWeights {
		const buf = (floats: number) => gpu.buffer(floats * 4, 'w');
		const snake = (C: number) => ({ a: buf(C), ib: buf(C) });
		const conv = (N: number, C: number, taps: number, bias = true) => ({
			w: buf(N * taps * C),
			b: bias ? buf(N) : null,
			N,
			C,
			taps,
			dil: 1
		});
		return {
			conv1: conv(32, 64, 7),
			pre: [],
			blocks: [8, 8, 6, 5].map((stride) => ({
				snake: snake(32),
				convT: { w: buf(stride * 32 * 2 * 32), b: buf(stride * 32), IC: 32, OC: 32, stride },
				units: [{ s1: snake(32), c1: conv(32, 32, 7), s2: snake(32), c2: conv(32, 32, 1) }]
			})),
			snake: snake(32),
			conv2: conv(2, 32, 7, false),
			halo: 16,
			name: 'stand-in'
		};
	}

	it('observes both readbacks in flight when the device fails them', async () => {
		const { gpu, device } = runtime();
		gpu.bindingLimit = 8 << 20;
		const vae = new VaeRunner(gpu, decoder(gpu));
		const T = 100;
		expect(Math.ceil(T / vae.core)).toBeGreaterThan(2);
		// tile i's readback is awaited once tile i + 1 has issued its own
		const reads: ((e: Error) => void)[] = [];
		gpu.readF32 = () => new Promise<Float32Array>((_, reject) => reads.push(reject));
		const failed = expect(vae.decode(new Float32Array(T * 64), T)).rejects.toThrow('first');
		await turn();
		expect(reads.length).toBe(2);
		reads[0](new Error('first'));
		reads[1](new Error('second'));
		await failed;
		await turn();
		expect(unhandled).toEqual([]);
		// its latents' buffer is not kept (made outside an error scope, it may be invalid)
		const lat = device.named('vae.lat');
		expect(lat.length).toBeGreaterThan(0);
		expect(lat.every((b) => b.destroyed)).toBe(true);
	});
});
