// Which kernels the sound tower dispatches, on a stand-in device: its f16 GEMM and attention where
// the GPU's profile, its features and the self-test allow them, and what it falls back to where
// one is missing. No kernel runs here: what they compute is validate.ts's, on a GPU.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebGpuGgufBackend } from './engine';
import { ALL_FAST, fastProfile } from './fastprofile';
import { Gpu, type GpuInfo } from './gpu';
import { rowWords } from './kernels';
import { FAST_FAMILIES, Backbone, type Layer, type NARWeights } from './model';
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

/** A stand-in for GPUDevice that keeps the label of every dispatch. */
class FakeDevice {
	ran: string[] = [];
	limits = { minUniformBufferOffsetAlignment: 256, minStorageBufferOffsetAlignment: 256 };
	features = new Set<string>();
	queue = { submit() {}, writeBuffer() {}, onSubmittedWorkDone: async () => {} };
	createBuffer(d: GPUBufferDescriptor) {
		return new FakeBuffer(d.size, d.label ?? '');
	}
	createShaderModule() {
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
			dispatchWorkgroups: () => this.ran.push(label),
			end() {}
		};
		return { beginComputePass: () => pass, copyBufferToBuffer() {}, finish: () => ({}) };
	}
	pushErrorScope() {}
	async popErrorScope() {
		return null;
	}
}

const LAYERS = 2;
const T = 300;
const PREFIX = 200;

/** A Mac's GPU as the engine sees it. */
const MAC: Partial<GpuInfo> = {
	vendor: 'apple',
	architecture: 'metal-3',
	f16: true,
	subgroups: true,
	subgroupMin: 32,
	subgroupMax: 32,
	subgroupLinear: 32
};

/** An engine on the stand-in device with a sound tower of two layers (buffers of no contents). */
async function engine(info: Partial<GpuInfo>, wgMem = 32768) {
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
			maxComputeWorkgroupStorageSize: wgMem,
			maxComputeWorkgroupsPerDimension: 65535
		},
		f16: false,
		subgroups: false,
		subgroupMin: 0,
		subgroupMax: 0,
		subgroupLinear: 0,
		...info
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
		vocab: 1024,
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
	const nar: NARWeights = {
		layers: Array.from({ length: LAYERS }, layer),
		norm: vec(),
		vae2llm: mat(2048, 64),
		vae2llmB: vec(),
		llm2vae: mat(64, 2048),
		llm2vaeB: vec(),
		t0: mat(2048, 256),
		t0B: vec(),
		t1: mat(2048, 2048),
		t1B: vec()
	};
	lm.nar = nar;
	await be.kvConfigure(1, 512);
	await lm.kv.ensure(LAYERS);
	lm.kv.lens[0] = PREFIX;
	/** The labels of one evaluation's dispatches, each once, in order of first use. */
	const run = async () => {
		device.ran = [];
		await lm.narVelocity(new Float32Array(T * 64), T, PREFIX, 0, 0.5);
		return [...new Set(device.ran)];
	};
	return { lm, gpu, run };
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

/** The layers' products and attention among an evaluation's labels. */
const heavy = (labels: string[]) => labels.filter((l) => /^(gemm|attn|q_half)/.test(l));

describe('the sound tower', () => {
	it('runs its f16 kernels on a Mac', async () => {
		const { lm, run } = await engine(MAC);
		expect(lm.profile).toBe(fastProfile('apple', 'metal-3'));
		expect(lm.fastPaths()).toMatchObject({
			flash: 'sg64',
			gemm: '64x128 fma',
			soundFlash: 'sg2 f16',
			soundGemm: '128x64 f16'
		});
		const labels = await run();
		// the latent projections at both ends keep fast mode's f32 GEMM
		expect(heavy(labels)).toEqual(['gemm.f32', 'gemm_half.f32', 'q_half', 'attn_sg2']);
	});

	it('computes what exact mode does with fast mode off', async () => {
		const { lm, run } = await engine(MAC);
		lm.fast = false;
		expect(lm.fastPaths()).toMatchObject({ soundFlash: '', soundGemm: '' });
		expect(heavy(await run())).toEqual(['gemm.f32', 'attn_f16x64']);
	});

	it('keeps the kernels a profile has without the f16 ones', async () => {
		const { lm, run } = await engine(MAC);
		lm.setProfile({ ...ALL_FAST, gemmHalf: false, flash2: false });
		lm.fastReady = true;
		expect(heavy(await run())).toEqual(['gemm.f32', 'attn_sg64']);
		// a GPU nobody has timed: the exact kernels
		lm.setProfile(fastProfile('nvidia', 'lovelace'));
		lm.fastReady = true;
		expect(lm.halfGemm || lm.flash2).toBe(false);
		expect(heavy(await run())).toEqual(['gemm.f32', 'attn_f16x64']);
	});

	it('falls back kernel by kernel when the self-test fails one', async () => {
		const { lm, run } = await engine(MAC);
		lm.fastBroken.add('gemmHalf');
		expect(heavy(await run())).toEqual(['gemm.f32', 'q_half', 'attn_sg2']);
		lm.fastBroken.add('flash2');
		expect(heavy(await run())).toEqual(['gemm.f32', 'attn_sg64']);
		// the f16 kernels do not lean on fast mode's f32 ones
		lm.fastBroken.clear();
		lm.fastBroken.add('gemm');
		lm.fastBroken.add('flash');
		expect(heavy(await run())).toEqual(['gemm.f32', 'gemm_half.f32', 'q_half', 'attn_sg2']);
		lm.setProfile({ ...fastProfile('arm', 'valhall'), gemmHalf: true, flash2: true });
		lm.fastReady = true;
		expect(lm.fastPaths()).toMatchObject({ gemm: 'exact', soundGemm: '128x64 f16' });
		expect(heavy(await run())).toEqual(['gemm.f32', 'gemm_half.f32', 'q_half', 'attn_sg2']);
	});

	it('does without what the device lacks', async () => {
		// no shader-f16: neither kernel
		const plain = await engine({ ...MAC, f16: false });
		plain.lm.setProfile(ALL_FAST);
		plain.lm.fastReady = true;
		expect(heavy(await plain.run())).toEqual(['gemm.f32', 'attn_f32']);
		// subgroups narrower than 16 lanes, or not in invocation order: the f16 GEMM alone
		for (const info of [
			{ ...MAC, subgroupMin: 8 },
			{ ...MAC, subgroupLinear: 0 },
			{ ...MAC, subgroups: false }
		]) {
			const e = await engine(info);
			expect(e.lm.flash2).toBe(false);
			expect(heavy(await e.run())).toEqual(['gemm.f32', 'gemm_half.f32', 'attn_f16x64']);
		}
		// 24 KiB of workgroup memory: no 64-row attention, f32 products on the small tile, and
		// the f16 GEMM's large tile still fits (13,824 bytes)
		const small = await engine(MAC, 24576);
		expect(small.lm.flash2).toBe(false);
		expect(small.lm.fastPaths()).toMatchObject({ gemm: '64x64 fma', soundGemm: '128x64 f16' });
		expect(heavy(await small.run())).toEqual(['gemm.f32', 'gemm_half.f32', 'attn_f16x32']);
	});

	it('reports the kernels of each part, or why all are exact', async () => {
		const report = async (info: Partial<GpuInfo>, fast = true) => {
			const { lm } = await engine(info);
			lm.fast = fast;
			lm.fastReady = true;
			return lm.kernelReport();
		};
		const exact = { music: ['exact'], sound: ['exact'], decoder: ['exact'] };
		expect(await report(MAC)).toEqual({
			use: 'fast',
			// steps of one and two rows keep the exact GEMV
			music: ['fast', 'exact'],
			sound: ['f16'],
			decoder: ['fast']
		});
		const mali = { subgroupMin: 16, subgroupMax: 16, subgroupLinear: 16 };
		expect(await report({ ...MAC, vendor: 'arm', architecture: 'valhall', ...mali })).toEqual({
			use: 'fast',
			music: ['fast', 'exact'],
			sound: ['f16', 'exact'],
			decoder: ['exact']
		});
		expect(await report(MAC, false)).toEqual({ use: 'off', ...exact });
		const nvidia = { ...MAC, vendor: 'nvidia', architecture: 'lovelace' };
		expect(await report(nvidia)).toEqual({ use: 'untimed', ...exact });
		// a timed GPU whose fast kernels all failed their test
		const { lm } = await engine(MAC);
		lm.fastReady = true;
		for (const f of FAST_FAMILIES) lm.fastBroken.add(f);
		expect(lm.kernelReport()).toEqual({ use: 'unfit', ...exact });
	});

	it('queues the same kernels paced', async () => {
		const { gpu, run } = await engine(MAC);
		const whole = await run();
		gpu.paced = true;
		expect(await run()).toEqual(whole);
	});
});
