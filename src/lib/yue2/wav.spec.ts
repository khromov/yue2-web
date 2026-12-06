import { describe, expect, it } from 'vitest';
import { normalizeAudio } from './wav';

/** yue2.cpp's audio_normalize, written plainly with a full sort. */
function reference(x: Float32Array, peakClip = 10): Float32Array {
	const out = Float32Array.from(x, (v) => (Number.isFinite(v) ? v : 0));
	const abs = Array.from(out, Math.abs).sort((a, b) => a - b);
	const ref = abs[Math.floor((out.length - 1) * (1 - peakClip / 1e6))];
	if (ref < 1e-6) return out;
	const gain = Math.fround(1 / ref);
	return out.map((v) => Math.max(-1, Math.min(1, Math.fround(v * gain))));
}

function noise(n: number, seed: number) {
	let s = seed;
	return Float32Array.from({ length: n }, () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return ((s / 2 ** 32) * 2 - 1) * 0.3;
	});
}

describe('normalizeAudio', () => {
	for (const [n, seed] of [
		[100000, 1],
		[480000, 2],
		[7, 3]
	]) {
		it(`matches the reference percentile normalisation (n=${n})`, () => {
			const x = noise(n, seed);
			x[Math.floor(n / 2)] = 4; // one wild sample above the 99.999th percentile
			expect(normalizeAudio(Float32Array.from(x))).toEqual(reference(x));
		});
	}

	it('zeroes non-finite samples and leaves silence alone', () => {
		const x = Float32Array.of(NaN, Infinity, 0, 0);
		expect([...normalizeAudio(x)]).toEqual([0, 0, 0, 0]);
	});
});
