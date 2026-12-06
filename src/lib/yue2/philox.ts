// Philox4x32-10 counter-based PRNG (same constants as cuRAND / Random123), port of yue2.cpp
// src/philox.h. The token draw keys it on the request seed and counts one subsequence per
// vocabulary entry, which is how cuRAND feeds torch.multinomial: equal seeds reproduce the
// reference stream.

const M0 = 0xd2511f53;
const M1 = 0xcd9e8d57;
const W0 = 0x9e3779b9;
const W1 = 0xbb67ae85;

/** 1 / 2^32 as float32, cuRAND's uniform conversion factor. */
export const CURAND_2POW32_INV = Math.fround(2.3283064365386963e-10);

/** High 32 bits of the unsigned 64-bit product a * b. */
function mulhi32(a: number, b: number): number {
	const aL = a & 0xffff;
	const aH = a >>> 16;
	const bL = b & 0xffff;
	const bH = b >>> 16;
	const ll = aL * bL;
	const lh = aL * bH;
	const hl = aH * bL;
	const hh = aH * bH;
	const mid = (ll >>> 16) + (lh & 0xffff) + (hl & 0xffff);
	return (hh + (lh >>> 16) + (hl >>> 16) + Math.floor(mid / 65536)) >>> 0;
}

/**
 * Philox4x32-10 of counter (c0, c1, c2, c3) under key (k0, k1). Writes the four output words into
 * `out` (to avoid allocating in the hot loop) and returns it.
 */
export function philox4x32_10(
	c0: number,
	c1: number,
	c2: number,
	c3: number,
	k0: number,
	k1: number,
	out: Uint32Array = new Uint32Array(4)
): Uint32Array {
	let x = c0 >>> 0,
		y = c1 >>> 0,
		z = c2 >>> 0,
		w = c3 >>> 0;
	let key0 = k0 >>> 0,
		key1 = k1 >>> 0;
	for (let round = 0; round < 10; round++) {
		if (round > 0) {
			key0 = (key0 + W0) >>> 0;
			key1 = (key1 + W1) >>> 0;
		}
		const hi0 = mulhi32(M0, x);
		const lo0 = Math.imul(M0, x) >>> 0;
		const hi1 = mulhi32(M1, z);
		const lo1 = Math.imul(M1, z) >>> 0;
		x = (hi1 ^ y ^ key0) >>> 0;
		y = lo1;
		z = (hi0 ^ w ^ key1) >>> 0;
		w = lo0;
	}
	out[0] = x;
	out[1] = y;
	out[2] = z;
	out[3] = w;
	return out;
}

/** cuRAND float conversion of one Philox word, on (0, 1]. */
export function curandUniform(x: number): number {
	return Math.fround(
		Math.fround(Math.fround(x) * CURAND_2POW32_INV) + Math.fround(CURAND_2POW32_INV * 0.5)
	);
}

/** Split a (possibly > 2^32) non-negative integer seed into its low and high 32-bit words. */
export function splitSeed(seed: number): [number, number] {
	const s = BigInt.asUintN(64, BigInt(Math.trunc(seed)));
	return [Number(s & 0xffffffffn), Number(s >> 32n)];
}
