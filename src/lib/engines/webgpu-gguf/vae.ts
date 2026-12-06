// Oobleck VAE decoder (m-a-p's YuE2-Vae and Ruach Studio's RS x3) on WebGPU, float32 weights and
// activations. The structure is read from the tensor shapes: conv1 -> pre units (RS x3) -> 6 x
// [snake -> ConvTranspose -> units] -> snake -> conv2. Unit i of a block uses dilation
// [1, 3, 9][i % 3]. Weight norm is folded at load (w = g * v / ||v||, per output channel).
//
// The stride-5 transposed convolution keeps output_padding = 1 (Ruach Studio's trainer, ComfyUI),
// so T latent frames give exactly 1920 * T samples; m-a-p's code and yue2.cpp end 64 samples
// earlier and differ only in the last few milliseconds.

import type { GGUFFile } from './gguf';
import { Gpu, p } from './gpu';
import { CONV_SHAPE, CONV_SMALL, convKernel, gemmBytes, type GemmShape } from './kernels';
import type { WeightLoader } from './weights';

interface Conv {
	w: GPUBuffer; // [N][taps][C]
	b: GPUBuffer | null;
	N: number;
	C: number;
	taps: number;
	dil: number;
}

interface ConvT {
	phases: GPUBuffer[]; // per phase r: [OC][2][IC]
	b: GPUBuffer;
	IC: number;
	OC: number;
	stride: number;
}

interface Snake {
	a: GPUBuffer; // exp(alpha)
	ib: GPUBuffer; // 1 / (exp(beta) + 1e-9)
}

interface Unit {
	s1: Snake;
	c1: Conv;
	s2: Snake;
	c2: Conv;
}

interface Block {
	snake: Snake;
	convT: ConvT;
	units: Unit[];
}

export interface VaeWeights {
	conv1: Conv;
	pre: Unit[];
	blocks: Block[];
	snake: Snake;
	conv2: Conv;
	halo: number;
	name: string;
}

const DILATIONS = [1, 3, 9];

/** Fold weight norm: v is [dim0][fan] row-major, g [dim0]. */
function foldWeightNorm(v: Float32Array, g: Float32Array): Float32Array {
	const d0 = g.length;
	const fan = v.length / d0;
	const out = new Float32Array(v.length);
	for (let d = 0; d < d0; d++) {
		let s = 0;
		for (let i = 0; i < fan; i++) s += v[d * fan + i] * v[d * fan + i];
		const k = g[d] / Math.sqrt(s);
		for (let i = 0; i < fan; i++) out[d * fan + i] = v[d * fan + i] * k;
	}
	return out;
}

function count(f: GGUFFile, re: RegExp): number {
	const seen = new Set<string>();
	for (const n of f.tensors.keys()) {
		const m = re.exec(n);
		if (m) seen.add(m[1]);
	}
	return seen.size;
}

export async function loadVae(
	ld: WeightLoader,
	f: GGUFFile,
	onLabel?: (s: string) => void
): Promise<VaeWeights> {
	const gpu = ld.gpu;
	const names = [...f.tensors.keys()].filter((n) => n.startsWith('decoder.'));
	ld.plan(names);
	const up = (data: Float32Array, label: string) => {
		if (data.byteLength > gpu.maxBinding)
			throw new Error(
				`The decoder weight ${label} (${(data.byteLength / 2 ** 20).toFixed(0)} MiB) exceeds this GPU's buffer binding limit of ${(gpu.maxBinding / 2 ** 20).toFixed(0)} MiB.`
			);
		const b = gpu.buffer(data.byteLength, label);
		gpu.write(b, 0, data);
		return b;
	};
	const snake = async (pre: string): Promise<Snake> => {
		const a = await ld.f32(pre + '.alpha');
		const b = await ld.f32(pre + '.beta');
		const ea = a.map((x) => Math.exp(x));
		const ib = b.map((x) => 1 / (Math.exp(x) + 1e-9));
		return { a: up(ea, pre + '.a'), ib: up(ib, pre + '.ib') };
	};
	const conv = async (pre: string, dil: number, bias = true): Promise<Conv> => {
		const t = ld.tensor(pre + '.weight_v');
		const [K, C, N] = t.dims; // PyTorch [N][C][K]
		const w = foldWeightNorm(await ld.f32(pre + '.weight_v'), await ld.f32(pre + '.weight_g'));
		const r = new Float32Array(w.length);
		for (let n = 0; n < N; n++)
			for (let c = 0; c < C; c++)
				for (let k = 0; k < K; k++) r[(n * K + k) * C + c] = w[(n * C + c) * K + k];
		return {
			w: up(r, pre + '.w'),
			b: bias ? up(await ld.f32(pre + '.bias'), pre + '.b') : null,
			N,
			C,
			taps: K,
			dil
		};
	};
	const convT = async (pre: string): Promise<ConvT> => {
		const t = ld.tensor(pre + '.weight_v');
		const [K, OC, IC] = t.dims; // PyTorch [IC][OC][K]
		const s = K / 2;
		const w = foldWeightNorm(await ld.f32(pre + '.weight_v'), await ld.f32(pre + '.weight_g'));
		const phases: GPUBuffer[] = [];
		for (let r = 0; r < s; r++) {
			const ph = new Float32Array(OC * 2 * IC);
			for (let oc = 0; oc < OC; oc++)
				for (let j = 0; j < 2; j++) {
					const k = r + j * s;
					const o = (oc * 2 + j) * IC;
					for (let ic = 0; ic < IC; ic++) ph[o + ic] = w[(ic * OC + oc) * K + k];
				}
			phases.push(up(ph, `${pre}.p${r}`));
		}
		return { phases, b: up(await ld.f32(pre + '.bias'), pre + '.b'), IC, OC, stride: s };
	};
	const unit = async (pre: string, dil: number): Promise<Unit> => ({
		s1: await snake(pre + '.snake1'),
		c1: await conv(pre + '.conv1', dil),
		s2: await snake(pre + '.snake2'),
		c2: await conv(pre + '.conv2', 1)
	});

	onLabel?.('Uploading the decoder');
	const conv1 = await conv('decoder.conv1', 1);
	const nPre = count(f, /^decoder\.pre\.(\d+)\./);
	const pre: Unit[] = [];
	for (let i = 0; i < nPre; i++) pre.push(await unit(`decoder.pre.${i}`, DILATIONS[i % 3]));
	const nBlocks = count(f, /^decoder\.block\.(\d+)\./);
	const blocks: Block[] = [];
	for (let b = 0; b < nBlocks; b++) {
		const bp = `decoder.block.${b}`;
		const nUnits = count(f, new RegExp(`^decoder\\.block\\.${b}\\.res_unit(\\d+)\\.`));
		const units: Unit[] = [];
		for (let u = 0; u < nUnits; u++)
			units.push(await unit(`${bp}.res_unit${u + 1}`, DILATIONS[u % 3]));
		blocks.push({ snake: await snake(bp + '.snake1'), convT: await convT(bp + '.conv_t1'), units });
	}
	const fin = await snake('decoder.snake1');
	const conv2 = await conv('decoder.conv2', 1, false);
	const metaHalo = Number(f.metadata.get('yue2-vae.halo_frames') ?? 0);
	return {
		conv1,
		pre,
		blocks,
		snake: fin,
		conv2,
		// m-a-p's decoder needs 12 frames of context each side, RS x3 says so in its metadata (60)
		halo: Math.max(16, metaHalo),
		name: String(f.metadata.get('general.name') ?? 'vae')
	};
}

export function freeVae(gpu: Gpu, v: VaeWeights) {
	const fs = (s: Snake) => {
		gpu.free(s.a);
		gpu.free(s.ib);
	};
	const fc = (c: Conv) => {
		gpu.free(c.w);
		gpu.free(c.b);
	};
	const fu = (u: Unit) => {
		fs(u.s1);
		fc(u.c1);
		fs(u.s2);
		fc(u.c2);
	};
	fc(v.conv1);
	v.pre.forEach(fu);
	for (const b of v.blocks) {
		fs(b.snake);
		b.convT.phases.forEach((x) => gpu.free(x));
		gpu.free(b.convT.b);
		b.units.forEach(fu);
	}
	fs(v.snake);
	fc(v.conv2);
}

export const HOP = 1920;

/** Most latent frames a tile keeps (its core); smaller when the GPU's buffers are smaller. */
const MAX_CORE = 512;
const MIN_CORE = 16;

export class VaeRunner {
	gpu: Gpu;
	w: VaeWeights;
	private bufs: GPUBuffer[] = [];
	private cap = 0;
	private dummy: GPUBuffer;
	private shape: GemmShape;
	private code: string;
	/**
	 * Latent frames each tile keeps. A tile of core + 2 * halo frames must fit the binding limit
	 * (about 480 KiB per frame: 1920 samples x 64 channels in f32). The output does not depend on
	 * it: every kept sample sees its whole receptive field inside the halo.
	 */
	core: number;

	constructor(gpu: Gpu, w: VaeWeights) {
		this.gpu = gpu;
		this.w = w;
		const perFrame = this.maxActivation(1) * 4;
		const frames = Math.floor(gpu.maxBinding / perFrame);
		this.core = Math.min(MAX_CORE, frames - 2 * w.halo);
		if (this.core < MIN_CORE)
			throw new Error(
				`This GPU's buffer binding limit (${(gpu.maxBinding / 2 ** 20).toFixed(0)} MiB) is too small for the decoder: a tile of ${MIN_CORE} + 2 x ${w.halo} latent frames needs ${(((MIN_CORE + 2 * w.halo) * perFrame) / 2 ** 20).toFixed(0)} MiB.`
			);
		this.shape = gpu.wgMem >= gemmBytes(CONV_SHAPE) ? CONV_SHAPE : CONV_SMALL;
		this.code = convKernel(this.shape);
		this.dummy = gpu.buffer(256, 'vae.dummy');
	}

	/** Largest activation (floats) of a T-frame tile (linear in T). */
	private maxActivation(T: number) {
		let t = T;
		let m = T * this.w.conv1.N;
		for (const b of this.w.blocks) {
			t *= b.convT.stride;
			m = Math.max(m, t * b.convT.OC, (t * b.convT.IC) / b.convT.stride);
		}
		return Math.max(m, t * 2);
	}

	/** Grow the two activation buffers; the old ones stay in place until the new ones exist. */
	private async ensure(floats: number) {
		if (this.cap >= floats) return;
		const bytes = floats * 4;
		if (bytes > this.gpu.maxBinding)
			throw new Error(`VAE tile too large for this GPU (${(bytes / 2 ** 20).toFixed(0)} MiB)`);
		const fresh: GPUBuffer[] = [];
		try {
			await this.gpu.scoped('Allocating the decoder tiles', () => {
				fresh.push(this.gpu.buffer(bytes, 'vae.a'), this.gpu.buffer(bytes, 'vae.b'));
			});
		} catch (e) {
			fresh.forEach((b) => this.gpu.free(b));
			throw e;
		}
		this.bufs.forEach((b) => this.gpu.free(b));
		this.bufs = fresh;
		this.cap = floats;
	}

	/** Y[(o*oa+ob), :] (+)= conv over X; see convKernel. */
	private convGemm(
		w: GPUBuffer,
		bias: GPUBuffer | null,
		x: GPUBuffer,
		y: GPUBuffer,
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
			this.code,
			[w, x, y, bias ?? this.dummy, snake?.a ?? this.dummy, snake?.ib ?? this.dummy],
			params,
			[Math.ceil(a.N / this.shape.BN), Math.ceil(a.M / this.shape.BM)],
			'conv'
		);
	}

	private conv(c: Conv, x: GPUBuffer, y: GPUBuffer, T: number, snake: Snake | null, acc = false) {
		const half = (c.taps - 1) / 2;
		this.convGemm(c.w, c.b, x, y, snake, {
			M: T,
			N: c.N,
			C: c.C,
			taps: c.taps,
			Tin: T,
			ia: 1,
			ib: -half * c.dil,
			ic: c.dil,
			oa: 1,
			ob: 0,
			acc
		});
	}

	private unit(u: Unit, x: GPUBuffer, tmp: GPUBuffer, T: number) {
		this.conv(u.c1, x, tmp, T, u.s1);
		this.conv(u.c2, tmp, x, T, u.s2, true);
	}

	/** ConvTranspose1d(k = 2s, stride s, padding ceil(s/2), output_padding s % 2) by phases. */
	private convT(c: ConvT, x: GPUBuffer, y: GPUBuffer, Tin: number, snake: Snake) {
		const s = c.stride;
		const pad = Math.ceil(s / 2);
		const Tout = Tin * s;
		for (let r = 0; r < s; r++) {
			const qmin = Math.ceil((pad - r) / s);
			const qmax = Math.floor((Tout - 1 + pad - r) / s);
			const M = qmax - qmin + 1;
			if (M <= 0) continue;
			this.convGemm(c.phases[r], c.b, x, y, snake, {
				M,
				N: c.OC,
				C: c.IC,
				taps: 2,
				Tin,
				ia: 1,
				ib: qmin,
				ic: -1,
				oa: s,
				ob: qmin * s + r - pad
			});
		}
		return Tout;
	}

	/** Decode one window of latents [T, 64] -> interleaved stereo [T*1920, 2] in a GPU buffer. */
	private async window(lat: Float32Array, T: number): Promise<GPUBuffer> {
		await this.ensure(Math.max(this.maxActivation(T), T * 64));
		let [a, b] = this.bufs;
		const inp = this.gpu.buffer(T * 64 * 4, 'vae.lat');
		try {
			this.gpu.write(inp, 0, lat);
			this.conv(this.w.conv1, inp, a, T, null);
			let t = T;
			for (const u of this.w.pre) this.unit(u, a, b, t);
			for (const blk of this.w.blocks) {
				t = this.convT(blk.convT, a, b, t, blk.snake);
				[a, b] = [b, a];
				for (const u of blk.units) this.unit(u, a, b, t);
				this.gpu.submit();
			}
			this.conv(this.w.conv2, a, b, t, this.w.snake);
			this.gpu.submit();
		} catch (e) {
			this.gpu.discard();
			throw e;
		} finally {
			this.gpu.free(inp); // submitted work keeps it alive until it completes
		}
		return b;
	}

	/**
	 * Tiled decode with an exact halo crop (vae_ggml_decode_tiled): each tile decodes
	 * [start - halo, end + halo) and keeps its core. Returns planar [2 * T * 1920].
	 */
	async decode(
		latents: Float32Array,
		T: number,
		onProgress?: (done: number, total: number) => void,
		signal?: AbortSignal
	) {
		if (!(Number.isInteger(T) && T >= 1) || latents.length < T * 64)
			throw new Error(`vaeDecode: ${latents.length} values cannot hold ${T} frames of 64`);
		const total = T * HOP;
		const out = new Float32Array(2 * total);
		const core = this.core;
		const halo = this.w.halo;
		const tiles = T <= core + 2 * halo ? 1 : Math.ceil(T / core);
		for (let i = 0; i < tiles; i++) {
			const start = tiles === 1 ? 0 : i * core;
			const end = tiles === 1 ? T : Math.min(T, start + core);
			const left = Math.max(0, start - halo);
			const right = Math.min(T, end + halo);
			const n = right - left;
			signal?.throwIfAborted();
			const y = await this.window(latents.subarray(left * 64, right * 64), n);
			const crop = (start - left) * HOP;
			const len = (end - start) * HOP;
			const inter = await this.gpu.readF32(y, crop * 2, len * 2);
			const o = start * HOP;
			for (let k = 0; k < len; k++) {
				out[o + k] = inter[2 * k];
				out[total + o + k] = inter[2 * k + 1];
			}
			onProgress?.(i + 1, tiles);
		}
		return out;
	}

	dispose() {
		this.bufs.forEach((b) => this.gpu.free(b));
		this.bufs = [];
		this.cap = 0;
		this.gpu.free(this.dummy);
	}
}
