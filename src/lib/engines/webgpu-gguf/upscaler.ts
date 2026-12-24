// The latent upscaler of Ruach Studio's 256 chain (their U1) on WebGPU, float32: YuE2's latents,
// 64 channels at 25 frames a second, in; the latents their D256 decoder reads, 128 channels at 50,
// out. A stack of residual units x + c2(silu(c1(silu(groupnorm(x))))), six at 25 Hz and four at 50,
// with a 1x1 map of the input beside it. Group norm takes its statistics over the whole song, so
// the song goes through in one piece (it is small here: 24 MiB a buffer for five minutes).
//
// Reference: yue2_vae_rs256.py in goldhub/YuE2-VAE-RS-x3 (VAE-RS/kit), Apache-2.0.

import { ConvRunner, freeConv, tapsFirst, uploadF32, type Conv } from './conv';
import { p, type Gpu } from './gpu';
import { GROUP_ROWS, GROUP_STATS, GROUP_STATS_JOIN, NORM_SILU } from './kernels';
import type { WeightLoader } from './weights';

/** Frames of context at each end, the end frame repeated (the reference's U1_PAD). */
const PAD = 4;
const GROUPS = 8;
/** Channels in, inside and out. */
const IN = 64;
const MID = 384;
export const WIDE = 128;

interface Unit {
	nw: GPUBuffer;
	nb: GPUBuffer;
	c1: Conv;
	c2: Conv;
}

export interface UpscalerWeights {
	inp: Conv;
	/** Units at 25 Hz, then those at 50 Hz. */
	a: Unit[];
	/** The doubling: a conv for the even output frames, one for the odd (foldDoubling). */
	up: [Conv, Conv];
	b: Unit[];
	out: Conv;
	skip: Conv;
}

const DILATIONS_A = [1, 2, 4, 8, 1, 2];
const DILATIONS_B = [1, 2, 4, 1];

/**
 * "Repeat every frame, then a 5-tap conv" as two 3-tap convs over the frames as they are: output
 * frame 2m + r reads the repeated frames 2m + r - 2 .. + 2, which are the frames m - 1, m and
 * m + 1, so taps that fall on one frame add up. `w` is [N][5][C]; returns r = 0 and r = 1.
 */
export function foldDoubling(w: Float32Array, N: number, C: number): [Float32Array, Float32Array] {
	const out: [Float32Array, Float32Array] = [
		new Float32Array(N * 3 * C),
		new Float32Array(N * 3 * C)
	];
	for (let r = 0; r < 2; r++)
		for (let n = 0; n < N; n++)
			for (let k = 0; k < 5; k++) {
				const tap = Math.floor((r + k - 2) / 2) + 1;
				for (let c = 0; c < C; c++) out[r][(n * 3 + tap) * C + c] += w[(n * 5 + k) * C + c];
			}
	return out;
}

export async function loadUpscaler(ld: WeightLoader): Promise<UpscalerWeights> {
	const gpu = ld.gpu;
	ld.plan([...ld.file.tensors.keys()]);
	const read = async (name: string, N: number, C: number, K: number) => {
		const [k, c, n] = ld.tensor(name + '.weight').dims; // PyTorch [N][C][K]
		if (n !== N || c !== C || k !== K)
			throw new Error(`${name}: ${n} x ${c} x ${k}, expected ${N} x ${C} x ${K}`);
		return tapsFirst(await ld.f32(name + '.weight'), N, C, K);
	};
	const bias = async (name: string) => uploadF32(gpu, await ld.f32(name + '.bias'), name + '.b');
	const conv = async (
		name: string,
		N: number,
		C: number,
		taps: number,
		dil = 1
	): Promise<Conv> => ({
		w: uploadF32(gpu, await read(name, N, C, taps), name + '.w'),
		b: await bias(name),
		N,
		C,
		taps,
		dil
	});
	const unit = async (name: string, dil: number): Promise<Unit> => ({
		nw: await ld.vector(name + '.n.weight'),
		nb: await ld.vector(name + '.n.bias'),
		c1: await conv(name + '.c1', MID, MID, 5, dil),
		c2: await conv(name + '.c2', MID, MID, 1)
	});
	const units = async (stack: string, dils: number[]) => {
		const out: Unit[] = [];
		for (let i = 0; i < dils.length; i++) out.push(await unit(`${stack}.${i}`, dils[i]));
		return out;
	};
	const inp = await conv('inp', MID, IN, 3);
	const a = await units('a', DILATIONS_A);
	const folded = foldDoubling(await read('up.1', MID, MID, 5), MID, MID);
	const upBias = await ld.f32('up.1.bias');
	const up = folded.map((w, r) => ({
		w: uploadF32(gpu, w, `up.${r}.w`),
		b: uploadF32(gpu, upBias, `up.${r}.b`),
		N: MID,
		C: MID,
		taps: 3,
		dil: 1
	})) as [Conv, Conv];
	const b = await units('b', DILATIONS_B);
	return {
		inp,
		a,
		up,
		b,
		out: await conv('out', WIDE, MID, 3),
		skip: await conv('skip', WIDE, IN, 1)
	};
}

export function freeUpscaler(gpu: Gpu, w: UpscalerWeights) {
	[w.inp, ...w.up, w.out, w.skip].forEach((c) => freeConv(gpu, c));
	for (const u of [...w.a, ...w.b]) {
		gpu.free(u.nw);
		gpu.free(u.nb);
		freeConv(gpu, u.c1);
		freeConv(gpu, u.c2);
	}
}

/** Paced (Gpu.paced): the rows of a conv handed to the GPU at a time. */
const PACED_ROWS = 4096;

export class UpscalerRunner extends ConvRunner {
	w: UpscalerWeights;

	constructor(gpu: Gpu, w: UpscalerWeights) {
		super(gpu);
		this.w = w;
	}

	/** `M` output frames, each at oa * o + ob of y, from the input frame o + first of x's `Tin`. */
	private async rows(
		c: Conv,
		x: GPUBuffer,
		y: GPUBuffer,
		Tin: number,
		M: number,
		o: { first?: number; oa?: number; ob?: number; acc?: boolean } = {}
	) {
		const { first = 0, oa = 1, ob = 0, acc } = o;
		const step = this.gpu.paced ? PACED_ROWS : M;
		for (let m = 0; m < M; m += step) {
			this.convGemm(c.w, c.b, x, y, null, {
				M: Math.min(step, M - m),
				N: c.N,
				C: c.C,
				taps: c.taps,
				Tin,
				ia: 1,
				ib: m + first - ((c.taps - 1) / 2) * c.dil,
				ic: c.dil,
				oa,
				ob: ob + m * oa,
				acc
			});
			await this.gpu.pace();
		}
	}

	/** y = silu(x) over `rows` rows, or silu of x's group norm with a unit's weight and bias. */
	private silu(x: GPUBuffer, y: GPUBuffer, rows: number, stats: GPUBuffer[], u?: Unit) {
		const C4 = MID / 4;
		const G4 = C4 / GROUPS;
		const [parts, whole] = stats;
		if (u) {
			const params = p(rows, C4, G4, GROUPS);
			const n = Math.ceil(rows / GROUP_ROWS) * GROUPS;
			this.gpu.dispatch(GROUP_STATS, [x, parts], params, Math.ceil(n / 64), 'group_stats');
			this.gpu.dispatch(GROUP_STATS_JOIN, [parts, whole], params, 1, 'group_stats_join');
		}
		const wgs = Math.ceil((rows * C4) / 256);
		const gx = Math.min(wgs, 32768);
		this.gpu.dispatch(
			NORM_SILU,
			[x, y, whole, u?.nw ?? this.dummy, u?.nb ?? this.dummy],
			p(rows * C4, C4, u ? G4 : 0, 0),
			[gx, Math.ceil(wgs / gx)],
			'norm_silu'
		);
	}

	/** Latents [T, 64] at 25 Hz -> [2T, 128] at 50 Hz. */
	async run(latents: Float32Array, T: number, signal?: AbortSignal): Promise<Float32Array> {
		signal?.throwIfAborted();
		const P = T + 2 * PAD;
		const padded = new Float32Array(P * IN);
		for (let t = 0; t < P; t++) {
			const s = Math.min(Math.max(t - PAD, 0), T - 1) * IN;
			padded.set(latents.subarray(s, s + IN), t * IN);
		}
		const gpu = this.gpu;
		const bytes = 2 * P * MID * 4;
		if (bytes > gpu.maxBinding)
			throw new Error(
				`${Math.round(T / 25)} s is too long for this GPU with the 256 chain (a buffer of ${Math.ceil(bytes / 2 ** 20)} MiB, its limit is ${Math.floor(gpu.maxBinding / 2 ** 20)} MiB): pick another decoder.`
			);
		const own: GPUBuffer[] = [];
		const buffer = (size: number, name: string) => {
			const b = gpu.buffer(size, `up.${name}`);
			own.push(b);
			return b;
		};
		try {
			const m = await gpu.scoped('Allocating the upscaler', () => ({
				x: buffer(P * IN * 4, 'x'),
				wide: buffer(2 * T * WIDE * 4, 'wide'),
				stats: [
					buffer(Math.ceil((2 * P) / GROUP_ROWS) * GROUPS * 8, 'parts'),
					buffer(GROUPS * 8, 'stats')
				],
				h: buffer(bytes, 'h'),
				t: buffer(bytes, 't'),
				s: buffer(bytes, 's')
			}));
			const { x, wide, stats, s } = m;
			let { h, t } = m;
			const unit = async (u: Unit, rows: number) => {
				this.silu(h, t, rows, stats, u);
				await this.rows(u.c1, t, s, rows, rows);
				this.silu(s, t, rows, stats);
				await this.rows(u.c2, t, h, rows, rows, { acc: true });
				signal?.throwIfAborted();
			};
			gpu.write(x, 0, padded);
			await this.rows(this.w.inp, x, h, P, P);
			for (const u of this.w.a) await unit(u, P);
			for (const ob of [0, 1]) await this.rows(this.w.up[ob], h, t, P, P, { oa: 2, ob });
			[h, t] = [t, h];
			for (const u of this.w.b) await unit(u, 2 * P);
			// the context at the ends is dropped here
			await this.rows(this.w.out, h, wide, 2 * P, 2 * T, { first: 2 * PAD });
			for (const ob of [0, 1])
				await this.rows(this.w.skip, x, wide, P, T, { first: PAD, oa: 2, ob, acc: true });
			return await gpu.readF32(wide, 0, 2 * T * WIDE);
		} catch (e) {
			if (!gpu.destroyed) gpu.discard();
			throw e;
		} finally {
			if (!gpu.destroyed) own.forEach((b) => gpu.free(b));
		}
	}
}
