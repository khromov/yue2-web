// Oobleck VAE decoder (m-a-p's YuE2-Vae and Ruach Studio's RS x3) on WebGPU, float32 weights and
// activations. The structure is read from the tensor shapes: conv1 -> pre units (RS x3) -> 6 x
// [snake -> ConvTranspose -> units] -> snake -> conv2. Unit i of a block uses dilation
// [1, 3, 9][i % 3]. Weight norm is folded at load (w = g * v / ||v||, per output channel).
//
// The stride-5 transposed convolution keeps output_padding = 1 (Ruach Studio's trainer, ComfyUI),
// so T latent frames give exactly 1920 * T samples; m-a-p's code and yue2.cpp end 64 samples
// earlier and differ only in the last few milliseconds.

import type { GGUFFile } from './gguf';
import { Gpu, p, type Binding } from './gpu';
import {
	CONV_OUT2,
	CONV_SHAPE,
	CONV_SMALL,
	convKernel,
	gemmBytes,
	snakeKernel,
	type GemmShape
} from './kernels';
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
	w: GPUBuffer; // the s phases stacked: [s][OC][2][IC] (phase r, tap j reads input q - j)
	b: GPUBuffer; // the bias s times: [s][OC]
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
		const ph = new Float32Array(s * OC * 2 * IC);
		for (let r = 0; r < s; r++)
			for (let oc = 0; oc < OC; oc++)
				for (let j = 0; j < 2; j++) {
					const k = r + j * s;
					const o = ((r * OC + oc) * 2 + j) * IC;
					for (let ic = 0; ic < IC; ic++) ph[o + ic] = w[(ic * OC + oc) * K + k];
				}
		const bias = await ld.f32(pre + '.bias');
		const bs = new Float32Array(s * OC);
		for (let r = 0; r < s; r++) bs.set(bias.subarray(0, OC), r * OC);
		return { w: up(ph, `${pre}.w`), b: up(bs, pre + '.b'), IC, OC, stride: s };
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
		gpu.free(b.convT.w);
		gpu.free(b.convT.b);
		b.units.forEach(fu);
	}
	fs(v.snake);
	fc(v.conv2);
}

export const HOP = 1920;

/**
 * Most latent frames a tile keeps (its core); smaller when the GPU's buffers are smaller. With the
 * halo cropped block by block, a 512-frame core wastes little work, and its two activation
 * buffers are ~240 MiB each instead of ~480 MiB at 1024. The output does not depend on the core.
 */
const MAX_CORE = 512;
/** Paced mode (Gpu.paced): the core of a tile, smaller pieces of work (the output is the same). */
const PACED_CORE = 128;
const MIN_CORE = 16;

/** The last blocks, which hold most of the samples: a submit after each, one before them. */
const HEAVY = 3;

/** Frames [a, b) of one level of a decoder window. */
type Span = [number, number];

export class VaeRunner {
	gpu: Gpu;
	w: VaeWeights;
	private bufs: GPUBuffer[] = [];
	private cap = 0;
	private dummy: GPUBuffer;
	private shape: GemmShape;
	/** Fast mode (backend.ts): the conv kernels accumulate with FMA (rounding only). */
	fast = false;
	private get code() {
		return convKernel(this.shape, false, false, this.fast);
	}
	/** The conv kernel with a read_write input, for an input and output in one buffer. */
	private get codeRw() {
		return convKernel(this.shape, true, false, this.fast);
	}
	/** The conv kernel of the stacked transposed-conv phases. */
	private get codeT() {
		return convKernel(this.shape, false, true, this.fast);
	}
	/** The latents of a tile (reused, grown when a tile needs more). */
	private lat: GPUBuffer | null = null;
	/**
	 * Latent frames each tile keeps: the largest core (up to MAX_CORE) whose cropped interior tile
	 * (core + 2 * halo frames, keeping the core's samples) fits the binding limit. The crop keeps
	 * only a few samples of halo at the widest levels, so small-buffer GPUs get a much larger core
	 * than an uncropped tile would allow. The output does not depend on it: every kept sample sees
	 * its whole receptive field inside the halo.
	 */
	core: number;

	/** The core decode() tiles with: paced (Gpu.paced), at most PACED_CORE. */
	get tileCore(): number {
		return this.gpu.paced ? Math.min(this.core, PACED_CORE) : this.core;
	}

	constructor(gpu: Gpu, w: VaeWeights) {
		this.gpu = gpu;
		this.w = w;
		const tileBytes = (core: number) =>
			this.plan(core + 2 * w.halo, w.halo * HOP, (w.halo + core) * HOP).floats * 4;
		if (tileBytes(MIN_CORE) > gpu.maxBinding)
			throw new Error(
				`This GPU's buffer binding limit (${(gpu.maxBinding / 2 ** 20).toFixed(0)} MiB) is too small for the decoder: a tile of ${MIN_CORE} latent frames needs ${(tileBytes(MIN_CORE) / 2 ** 20).toFixed(0)} MiB.`
			);
		// the cropped tile grows with its core: the largest core that fits, by bisection
		let lo = MIN_CORE;
		let hi = MAX_CORE;
		while (lo < hi) {
			const mid = Math.ceil((lo + hi) / 2);
			if (tileBytes(mid) <= gpu.maxBinding) lo = mid;
			else hi = mid - 1;
		}
		this.core = lo;
		this.shape = gpu.wgMem >= gemmBytes(CONV_SHAPE) ? CONV_SHAPE : CONV_SMALL;
		this.dummy = gpu.buffer(256, 'vae.dummy');
	}

	/**
	 * The halo crop of a window of T latent frames that keeps output samples [o0, o1) of its last
	 * level: a backward receptive-field pass through every conv gives, at each block's input, the
	 * frames [a, b) its transposed conv must read (`blocks`, window coordinates of that level), and
	 * the output conv's input (`out`). Spans are clipped to their level, whose ends read zeros as
	 * in the full window. Only the needed outputs are computed at each block boundary: each of
	 * them reads the same inputs as in the full window, so it keeps every bit. `floats`: the
	 * largest activation of the cropped tile.
	 */
	private plan(T: number, o0: number, o1: number) {
		const w = this.w;
		const B = w.blocks.length;
		const lens = [T];
		for (const b of w.blocks) lens.push(lens[lens.length - 1] * b.convT.stride);
		const conv = ([a, b]: Span, c: Conv, L: number): Span => {
			const r = ((c.taps - 1) / 2) * c.dil;
			return [Math.max(0, a - r), Math.min(L, b + r)];
		};
		let L = lens[B];
		const out = conv([o0, o1], w.conv2, L);
		let need = out;
		const blocks = new Array<Span>(B);
		for (let i = B - 1; i >= 0; i--) {
			const blk = w.blocks[i];
			// a residual unit x + c2(c1(x)) reads c1's span of c2's span
			for (let u = blk.units.length - 1; u >= 0; u--)
				need = conv(conv(need, blk.units[u].c2, L), blk.units[u].c1, L);
			// transposed conv: output o reads inputs floor((o + pad) / s) - 1 and floor((o + pad) / s)
			const s = blk.convT.stride;
			const pad = Math.ceil(s / 2);
			L /= s;
			need = [
				Math.max(0, Math.floor((need[0] + pad) / s) - 1),
				Math.min(L, Math.floor((need[1] - 1 + pad) / s) + 1)
			];
			blocks[i] = need;
		}
		let floats = T * w.conv1.N;
		for (let i = 0; i < B; i++) {
			const c = w.blocks[i].convT;
			floats = Math.max(floats, (blocks[i][1] - blocks[i][0]) * c.stride * c.OC);
		}
		floats = Math.max(floats, (o1 - o0) * 2);
		return { blocks, out, floats };
	}

	/** Largest activation (floats) of a T-frame tile (linear in T), uncropped: sizes the core. */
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
			a.shared ? this.codeRw : this.code,
			[w, x, y, bias ?? this.dummy, snake?.a ?? this.dummy, snake?.ib ?? this.dummy],
			params,
			[Math.ceil(a.N / this.shape.BN), Math.ceil(a.M / this.shape.BM)],
			'conv'
		);
	}

	private conv(
		c: Conv,
		x: Binding,
		y: Binding,
		T: number,
		snake: Snake | null,
		acc = false,
		shared = false
	) {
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
			acc,
			shared
		});
	}

	/**
	 * The snake of `C` channels over `n` floats of x, once per element: in place, or into y. The
	 * convs that follow read it without their own snake, which their aload() would otherwise
	 * recompute in every tap and every 64-column output tile.
	 */
	private snake(s: Snake, x: Binding, n: number, C: number, y?: Binding) {
		const n4 = n / 4;
		const wgs = Math.ceil(n4 / 256);
		const gx = Math.min(wgs, 32768);
		this.gpu.dispatch(
			snakeKernel(!y),
			y ? [x, y, s.a, s.ib] : [x, s.a, s.ib],
			p(n4, C / 4, 0, 0),
			[gx, Math.ceil(wgs / gx)],
			'snake'
		);
	}

	/**
	 * The snake in place over rows [skip, skip + n) of x (C channels a row): those rows alone when
	 * their offset meets the binding alignment, else rows [0, skip + n).
	 */
	private snakeRows(s: Snake, x: GPUBuffer, skip: number, n: number, C: number) {
		const off = skip * C * 4;
		if (off % this.gpu.device.limits.minStorageBufferOffsetAlignment === 0)
			this.snake(s, { buffer: x, offset: off, size: n * C * 4 }, n * C, C);
		else this.snake(s, x, (skip + n) * C, C);
	}

	/**
	 * Residual unit x += c2(snake2(c1(snake1(x)))), tmp as scratch. snake1(x) goes to tmp's upper
	 * half when tmp holds twice x (every level but the last), c1 writes the lower half (one buffer,
	 * two ranges: the read_write kernel); snake2 runs in place on c1's output.
	 */
	private unit(u: Unit, x: GPUBuffer, tmp: GPUBuffer, T: number) {
		const n = T * u.c1.C;
		if (2 * n <= this.cap && u.c1.N === u.c1.C) {
			const lo = { buffer: tmp, offset: 0, size: n * 4 };
			const hi = { buffer: tmp, offset: n * 4, size: n * 4 };
			this.snake(u.s1, x, n, u.c1.C, hi);
			this.conv(u.c1, hi, lo, T, null, false, true);
		} else this.conv(u.c1, x, tmp, T, u.s1);
		this.snake(u.s2, tmp, T * u.c2.C, u.c2.C);
		this.conv(u.c2, tmp, x, T, null, true);
	}

	/**
	 * ConvTranspose1d(k = 2s, stride s, padding ceil(s/2), output_padding s % 2) over snake(x): x
	 * is dead afterwards, so the snake runs once, in place. x holds this level from frame x0 on;
	 * only input frames [a, b) are read (the halo crop): the output is the frames [a * s, b * s),
	 * from row 0 of y. Returns their count. One dispatch over the stacked phases: input frame q
	 * (q = 0..Tin) writes output frames q * s - pad + r, r < s, those inside the output; phase r
	 * of frame o = q * s - pad + r reads inputs q and q - 1.
	 */
	private convT(c: ConvT, x: GPUBuffer, y: GPUBuffer, x0: number, [a, b]: Span, snake: Snake) {
		const Tin = b - a;
		const skip = a - x0;
		this.snakeRows(snake, x, skip, Tin, c.IC);
		const s = c.stride;
		const pad = Math.ceil(s / 2);
		const Tout = Tin * s;
		const M = Tin + 1;
		const N = s * c.OC;
		const params = p(
			M,
			N,
			c.IC,
			2,
			skip + Tin,
			['i', 1],
			['i', skip],
			['i', -1],
			s,
			['i', -pad],
			c.OC,
			1,
			Tout,
			0,
			0,
			0
		);
		this.gpu.dispatch(
			this.codeT,
			[c.w, x, y, c.b, this.dummy, this.dummy],
			params,
			[Math.ceil(N / this.shape.BN), Math.ceil(M / this.shape.BM)],
			'convT'
		);
		return Tout;
	}

	/**
	 * The last conv (64 -> 2 channels) over snake(x), x dead afterwards: the snake in place, then
	 * one thread per output frame (CONV_OUT2) instead of a 64-column tile of 62 padding columns.
	 * x holds this level from frame x0 on; the snake covers the input frames `inp`, the conv
	 * writes output frames [o0, o1) from row 0 of y.
	 */
	private convOut(
		c: Conv,
		x: GPUBuffer,
		y: GPUBuffer,
		x0: number,
		inp: Span,
		[o0, o1]: Span,
		snake: Snake
	) {
		const half = (c.taps - 1) / 2;
		const M = o1 - o0;
		const Tin = inp[1] - x0;
		const ib = o0 - x0 - half * c.dil;
		if (c.N !== 2 || c.C % 4) {
			this.convGemm(c.w, c.b, x, y, snake, {
				M,
				N: c.N,
				C: c.C,
				taps: c.taps,
				Tin,
				ia: 1,
				ib,
				ic: c.dil,
				oa: 1,
				ob: 0
			});
			return;
		}
		const n = inp[1] - inp[0];
		this.snakeRows(snake, x, inp[0] - x0, n, c.C);
		const params = p(
			M,
			c.N,
			c.C,
			c.taps,
			Tin,
			['i', 1],
			['i', ib],
			['i', c.dil],
			1,
			0,
			c.N,
			c.b ? 1 : 0
		);
		const wgs = Math.ceil(M / 256);
		const gx = Math.min(wgs, 32768);
		this.gpu.dispatch(
			CONV_OUT2,
			[c.w, x, y, c.b ?? this.dummy],
			params,
			[gx, Math.ceil(wgs / gx)],
			'conv_out2'
		);
	}

	/**
	 * Decode one window of latents [T, 64] to the interleaved stereo samples [o0, o1) of its
	 * output, [o1 - o0, 2] from row 0 of the returned GPU buffer. Every block computes only the
	 * frames the kept samples need (plan: the halo crop).
	 */
	private async window(lat: Float32Array, T: number, o0: number, o1: number): Promise<GPUBuffer> {
		const plan = this.plan(T, o0, o1);
		await this.ensure(Math.max(plan.floats, T * 64));
		if (!this.lat || this.lat.size < T * 64 * 4) {
			// submitted work that reads the old one keeps it alive until it completes
			this.gpu.free(this.lat);
			this.lat = null;
			this.lat = this.gpu.buffer(T * 64 * 4, 'vae.lat');
		}
		const inp = this.lat;
		let [a, b] = this.bufs;
		try {
			// queued after the previous tile's submitted work, which has read it
			this.gpu.write(inp, 0, lat);
			// paced (Gpu.paced): every conv and unit waited for, the GPU never handed more at a time
			const paced = this.gpu.paced;
			this.conv(this.w.conv1, inp, a, T, null);
			if (paced) await this.gpu.pace();
			let t = T;
			let x0 = 0; // the level's frame at row 0 of a
			for (const u of this.w.pre) {
				this.unit(u, a, b, t);
				if (paced) await this.gpu.pace();
			}
			const B = this.w.blocks.length;
			for (let i = 0; i < B; i++) {
				const blk = this.w.blocks[i];
				const span = plan.blocks[i];
				t = this.convT(blk.convT, a, b, x0, span, blk.snake);
				x0 = span[0] * blk.convT.stride;
				[a, b] = [b, a];
				if (paced) await this.gpu.pace();
				for (const u of blk.units) {
					this.unit(u, a, b, t);
					if (paced) await this.gpu.pace();
				}
				// one command buffer up to the first heavy block (the last three: most of the samples)
				if (i >= B - HEAVY) this.gpu.submit();
			}
			this.convOut(this.w.conv2, a, b, x0, plan.out, [o0, o1], this.w.snake);
			// a piece like the others when paced: the next tile's first waits for it
			if (paced) await this.gpu.pace();
			else this.gpu.submit();
		} catch (e) {
			this.gpu.discard();
			throw e;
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
		const core = this.tileCore;
		const halo = this.w.halo;
		// one tile only when the whole song's window fits (it is not cropped): else tiles of `core`
		const single = T <= core + 2 * halo && this.plan(T, 0, total).floats * 4 <= this.gpu.maxBinding;
		const tiles = single ? 1 : Math.ceil(T / core);
		// tile i's readback is in flight while tile i + 1 is queued (its copy is queued first, so
		// the next tile cannot overwrite the samples before they are copied)
		type Tile = { read: Promise<Float32Array>; o: number; len: number };
		/** The newest readback: awaited one tile later (or at the end). */
		let last: Tile | null = null;
		const drain = async ({ read, o, len }: Tile, i: number) => {
			const inter = await read;
			for (let k = 0; k < len; k++) {
				out[o + k] = inter[2 * k];
				out[total + o + k] = inter[2 * k + 1];
			}
			onProgress?.(i, tiles);
		};
		try {
			for (let i = 0; i < tiles; i++) {
				const start = tiles === 1 ? 0 : i * core;
				const end = tiles === 1 ? T : Math.min(T, start + core);
				const left = Math.max(0, start - halo);
				const right = Math.min(T, end + halo);
				const n = right - left;
				signal?.throwIfAborted();
				const crop = (start - left) * HOP;
				const len = (end - start) * HOP;
				const y = await this.window(latents.subarray(left * 64, right * 64), n, crop, crop + len);
				const prev = last;
				const read = this.gpu.readF32(y, 0, len * 2);
				// observed at once: it can fail while the tile before it is awaited or the next one
				// is queued (a lost device fails both), which must not be an unhandled rejection
				read.catch(() => {});
				last = { read, o: start * HOP, len };
				if (prev) await drain(prev, i);
			}
			await drain(last!, tiles);
		} catch (e) {
			// the latents' buffer is made outside an error scope (the tiles' are scoped): one the
			// device could not create (out of memory) stays invalid, and reused it would fail every
			// later decode. The next one makes it anew.
			this.gpu.free(this.lat);
			this.lat = null;
			throw e;
		} finally {
			// a failed or aborted decode leaves no read in flight
			await last?.read.catch(() => {});
		}
		return out;
	}

	dispose() {
		this.bufs.forEach((b) => this.gpu.free(b));
		this.bufs = [];
		this.cap = 0;
		this.gpu.free(this.lat);
		this.lat = null;
		this.gpu.free(this.dummy);
	}
}
