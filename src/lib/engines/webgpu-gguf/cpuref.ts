// CPU reference dequantizers (ports of ggml's dequantize_row_q6_K / q8_0) used to check the
// GPU repack and the kernels' weight fetch.

import { GGML } from './gguf';
import { denseToF32, halfToFloat } from './weights';

export function dequantQ6K(b: Uint8Array): Float32Array {
	const nb = b.length / 210;
	const y = new Float32Array(nb * 256);
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	for (let i = 0; i < nb; i++) {
		const base = i * 210;
		const d = halfToFloat(dv.getUint16(base + 208, true));
		for (let n = 0; n < 2; n++) {
			const ql = base + n * 64;
			const qh = base + 128 + n * 32;
			const sc = base + 192 + n * 8;
			const yo = i * 256 + n * 128;
			for (let l = 0; l < 32; l++) {
				const is = l >> 4;
				const h = b[qh + l];
				const q1 = ((b[ql + l] & 15) | (((h >> 0) & 3) << 4)) - 32;
				const q2 = ((b[ql + l + 32] & 15) | (((h >> 2) & 3) << 4)) - 32;
				const q3 = ((b[ql + l] >> 4) | (((h >> 4) & 3) << 4)) - 32;
				const q4 = ((b[ql + l + 32] >> 4) | (((h >> 6) & 3) << 4)) - 32;
				const s = (k: number) => dv.getInt8(sc + is + k);
				y[yo + l] = d * s(0) * q1;
				y[yo + l + 32] = d * s(2) * q2;
				y[yo + l + 64] = d * s(4) * q3;
				y[yo + l + 96] = d * s(6) * q4;
			}
		}
	}
	return y;
}

export function dequantQ8(b: Uint8Array): Float32Array {
	const nb = b.length / 34;
	const y = new Float32Array(nb * 32);
	const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
	for (let i = 0; i < nb; i++) {
		const d = halfToFloat(dv.getUint16(i * 34, true));
		for (let k = 0; k < 32; k++) y[i * 32 + k] = d * dv.getInt8(i * 34 + 2 + k);
	}
	return y;
}

export function dequant(type: number, b: Uint8Array): Float32Array {
	if (type === GGML.Q6_K) return dequantQ6K(b);
	if (type === GGML.Q8_0) return dequantQ8(b);
	return denseToF32(type, b);
}

/**
 * A latent upscaler (upscaler.ts) of random weights, as its safetensors file lays it out, and its
 * forward pass in f64 written as the reference is (yue2_vae_rs256.py: pad, repeat, crop), to check
 * the GPU's without a model file.
 */
export function randomUpscaler(seed: number) {
	let s = seed >>> 0;
	const random = () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32 - 0.5;
	};
	const MID = 384;
	const weights = new Map<string, { shape: number[]; data: Float32Array }>();
	const put = (name: string, shape: number[], scale: number, offset = 0) => {
		const n = shape.reduce((a, b) => a * b, 1);
		weights.set(name, {
			shape,
			data: Float32Array.from({ length: n }, () => random() * scale + offset)
		});
	};
	const conv = (name: string, N: number, C: number, K: number) => {
		put(`${name}.weight`, [N, C, K], 3 / Math.sqrt(C * K));
		put(`${name}.bias`, [N], 0.2);
	};
	const stacks: [string, number[]][] = [
		['a', [1, 2, 4, 8, 1, 2]],
		['b', [1, 2, 4, 1]]
	];
	conv('inp', MID, 64, 3);
	conv('up.1', MID, MID, 5);
	conv('out', 128, MID, 3);
	conv('skip', 128, 64, 1);
	for (const [stack, dils] of stacks)
		dils.forEach((_, i) => {
			put(`${stack}.${i}.n.weight`, [MID], 0.5, 1);
			put(`${stack}.${i}.n.bias`, [MID], 0.5);
			conv(`${stack}.${i}.c1`, MID, MID, 5);
			conv(`${stack}.${i}.c2`, MID, MID, 1);
		});

	type Rows = { T: number; C: number; v: Float64Array };
	const runConv = (name: string, x: Rows, dil = 1): Rows => {
		const [N, C, K] = weights.get(`${name}.weight`)!.shape;
		const w = weights.get(`${name}.weight`)!.data;
		const b = weights.get(`${name}.bias`)!.data;
		const v = new Float64Array(x.T * N);
		for (let t = 0; t < x.T; t++)
			for (let n = 0; n < N; n++) {
				let a = b[n];
				for (let k = 0; k < K; k++) {
					const from = t + (k - (K - 1) / 2) * dil;
					if (from < 0 || from >= x.T) continue;
					for (let c = 0; c < C; c++) a += w[(n * C + c) * K + k] * x.v[from * C + c];
				}
				v[t * N + n] = a;
			}
		return { T: x.T, C: N, v };
	};
	const silu = (x: Rows): Rows => ({ ...x, v: x.v.map((a) => a / (1 + Math.exp(-a))) });
	const norm = (name: string, x: Rows): Rows => {
		const w = weights.get(`${name}.weight`)!.data;
		const b = weights.get(`${name}.bias`)!.data;
		const v = new Float64Array(x.v.length);
		const per = x.C / 8;
		for (let g = 0; g < 8; g++) {
			const each = (f: (i: number, c: number) => void) => {
				for (let t = 0; t < x.T; t++)
					for (let c = g * per; c < (g + 1) * per; c++) f(t * x.C + c, c);
			};
			let mean = 0;
			each((i) => (mean += x.v[i] / (x.T * per)));
			let variance = 0;
			each((i) => (variance += (x.v[i] - mean) ** 2 / (x.T * per)));
			each((i, c) => (v[i] = ((x.v[i] - mean) / Math.sqrt(variance + 1e-5)) * w[c] + b[c]));
		}
		return { ...x, v };
	};
	const add = (x: Rows, y: Rows): Rows => ({ ...x, v: x.v.map((a, i) => a + y.v[i]) });
	const twice = (x: Rows): Rows => {
		const v = new Float64Array(2 * x.v.length);
		for (let t = 0; t < 2 * x.T; t++)
			v.set(x.v.subarray((t >> 1) * x.C, ((t >> 1) + 1) * x.C), t * x.C);
		return { T: 2 * x.T, C: x.C, v };
	};
	const forward = (latents: Float32Array, T: number): Float64Array => {
		const x: Rows = { T: T + 8, C: 64, v: new Float64Array((T + 8) * 64) };
		for (let t = 0; t < T + 8; t++) {
			const from = Math.min(Math.max(t - 4, 0), T - 1) * 64;
			x.v.set(latents.subarray(from, from + 64), t * 64);
		}
		let h = runConv('inp', x);
		for (const [stack, dils] of stacks) {
			if (stack === 'b') h = runConv('up.1', twice(h));
			dils.forEach((dil, i) => {
				const u = `${stack}.${i}`;
				h = add(h, runConv(`${u}.c2`, silu(runConv(`${u}.c1`, silu(norm(`${u}.n`, h)), dil))));
			});
		}
		const y = add(runConv('out', h), runConv('skip', twice(x)));
		return y.v.slice(8 * 128, (8 + 2 * T) * 128);
	};
	return { random, weights, forward };
}
