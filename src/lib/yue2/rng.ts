// torch.randn on a CPU generator, bit-compatible with PyTorch (port of yue2.cpp
// src/torch-cpu-rng.h). The NAR draws its initial noise this way whatever the device, so this
// stream decides which take a sound seed produces.

/** std::mt19937 (identical to ATen's CPU engine, seeding included). */
export class MT19937 {
	private mt = new Uint32Array(624);
	private index = 625;

	constructor(seed: number) {
		this.mt[0] = seed >>> 0;
		for (let i = 1; i < 624; i++) {
			const prev = this.mt[i - 1] ^ (this.mt[i - 1] >>> 30);
			this.mt[i] = (Math.imul(1812433253, prev) + i) >>> 0;
		}
		this.index = 624;
	}

	private twist() {
		const mt = this.mt;
		for (let i = 0; i < 624; i++) {
			const y = (mt[i] & 0x80000000) | (mt[(i + 1) % 624] & 0x7fffffff);
			let v = mt[(i + 397) % 624] ^ (y >>> 1);
			if (y & 1) v ^= 0x9908b0df;
			mt[i] = v >>> 0;
		}
		this.index = 0;
	}

	nextU32(): number {
		if (this.index >= 624) this.twist();
		let y = this.mt[this.index++];
		y ^= y >>> 11;
		y ^= (y << 7) & 0x9d2c5680;
		y ^= (y << 15) & 0xefc60000;
		y ^= y >>> 18;
		return y >>> 0;
	}
}

const INV_2_24 = 1 / 16777216;

/** uniform_real_distribution<float> as ATen does it: the low 24 bits scaled into [0, 1). */
function uniform(engine: MT19937): number {
	return Math.fround((engine.nextU32() & 0x00ffffff) * INV_2_24);
}

/** Box–Muller over a block of 16 uniforms, pairing j with j + 8. */
function normalFill16(data: Float32Array, at: number) {
	for (let j = 0; j < 8; j++) {
		const u1 = Math.fround(1 - data[at + j]);
		const u2 = data[at + j + 8];
		const radius = Math.fround(Math.sqrt(Math.fround(-2 * Math.fround(Math.log(u1)))));
		const theta = Math.fround(2.0 * Math.PI * u2);
		data[at + j] = Math.fround(radius * Math.fround(Math.cos(theta)));
		data[at + j + 8] = Math.fround(radius * Math.fround(Math.sin(theta)));
	}
}

/**
 * torch.manual_seed(seed); torch.randn(n) (float32, n >= 16). The high word of the seed is dropped,
 * as torch does for the CPU generator.
 */
export function torchRandn(seed: number, n: number): Float32Array {
	if (n < 16) throw new Error('torchRandn: the vectorized path needs at least 16 values');
	const out = new Float32Array(n);
	const engine = new MT19937(Number(BigInt.asUintN(32, BigInt(Math.trunc(seed)))));
	for (let i = 0; i < n; i++) out[i] = uniform(engine);
	for (let i = 0; i + 16 <= n; i += 16) normalFill16(out, i);
	if (n % 16 !== 0) {
		// ATen redraws the trailing block instead of padding it
		const at = n - 16;
		for (let i = 0; i < 16; i++) out[at + i] = uniform(engine);
		normalFill16(out, at);
	}
	return out;
}

/** A random seed for the UI: a non-negative 31-bit integer. */
export function randomSeed(): number {
	return crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
}
