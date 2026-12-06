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
