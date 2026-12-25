// What the decoder (vae.ts) and the latent upscaler (upscaler.ts) share: 1-D convolutions over
// time-major activations [T, C], float32, on convKernel.

import { type Binding, type Gpu, p } from './gpu';
import { CONV_SHAPE, CONV_SMALL, convKernel, gemmBytes, type GemmShape } from './kernels';

export interface Conv {
	w: GPUBuffer; // [N][taps][C]
	b: GPUBuffer | null;
	N: number;
	C: number;
	taps: number;
	dil: number;
	/** Input frames an output frame moves on by (1 unless given). */
	stride?: number;
}

export interface Snake {
	a: GPUBuffer; // exp(alpha)
	ib: GPUBuffer; // 1 / (exp(beta) + 1e-9)
}

/** PyTorch's [N][C][K] conv weight in the kernel's order, [N][K][C]. */
export function tapsFirst(w: Float32Array, N: number, C: number, K: number): Float32Array {
	const r = new Float32Array(w.length);
	for (let n = 0; n < N; n++)
		for (let c = 0; c < C; c++)
			for (let k = 0; k < K; k++) r[(n * K + k) * C + c] = w[(n * C + c) * K + k];
	return r;
}

/** `data` in a buffer of its own; refused when a kernel could not bind it. */
export function uploadF32(gpu: Gpu, data: Float32Array, label: string): GPUBuffer {
	if (data.byteLength > gpu.maxBinding)
		throw new Error(
			`The decoder weight ${label} (${(data.byteLength / 2 ** 20).toFixed(0)} MiB) exceeds this GPU's buffer binding limit of ${(gpu.maxBinding / 2 ** 20).toFixed(0)} MiB.`
		);
	const b = gpu.buffer(data.byteLength, label);
	gpu.write(b, 0, data);
	return b;
}

export function freeConv(gpu: Gpu, c: Conv) {
	gpu.free(c.w);
	gpu.free(c.b);
}

export class ConvRunner {
	gpu: Gpu;
	protected shape: GemmShape;
	protected dummy: GPUBuffer;
	/** Fast mode (backend.ts): the conv kernels accumulate with FMA (rounding only). */
	fast = false;

	constructor(gpu: Gpu) {
		this.gpu = gpu;
		this.shape = gpu.wgMem >= gemmBytes(CONV_SHAPE) ? CONV_SHAPE : CONV_SMALL;
		this.dummy = gpu.buffer(256, 'conv.dummy');
	}

	/** Y[(o*oa+ob), :] (+)= conv over X; see convKernel. */
	protected convGemm(
		w: GPUBuffer,
		bias: GPUBuffer | null,
		x: Binding,
		y: Binding,
		snake: Snake | null,
		a: {
			M: number;
			N: number;
			C: number;
			taps: number;
			Tin: number;
			ia: number;
			ib: number;
			ic: number;
			oa: number;
			ob: number;
			acc?: boolean;
			/** x and y are ranges of one buffer (the read_write kernel) */
			shared?: boolean;
		}
	) {
		const flags = (bias ? 1 : 0) | (a.acc ? 2 : 0) | (snake ? 4 : 0);
		const params = p(
			a.M,
			a.N,
			a.C,
			a.taps,
			a.Tin,
			['i', a.ia],
			['i', a.ib],
			['i', a.ic],
			a.oa,
			a.ob,
			a.N,
			flags
		);
		this.gpu.dispatch(
			convKernel(this.shape, a.shared, false, this.fast),
			[w, x, y, bias ?? this.dummy, snake?.a ?? this.dummy, snake?.ib ?? this.dummy],
			params,
			[Math.ceil(a.N / this.shape.BN), Math.ceil(a.M / this.shape.BM)],
			'conv'
		);
	}

	/** T output frames, "same" zero padding (input: T frames, or T * stride). */
	protected conv(
		c: Conv,
		x: Binding,
		y: Binding,
		T: number,
		snake: Snake | null,
		acc = false,
		shared = false
	) {
		const half = (c.taps - 1) / 2;
		const stride = c.stride ?? 1;
		this.convGemm(c.w, c.b, x, y, snake, {
			M: T,
			N: c.N,
			C: c.C,
			taps: c.taps,
			Tin: T * stride,
			ia: stride,
			ib: -half * c.dil,
			ic: c.dil,
			oa: 1,
			ob: 0,
			acc,
			shared
		});
	}

	dispose() {
		this.gpu.free(this.dummy);
	}
}
