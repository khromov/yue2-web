import { describe, expect, it } from 'vitest';
import { Fft } from './fft';

function noise(n: number, seed: number): Float64Array {
	let s = seed;
	return Float64Array.from({ length: n }, () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 31 - 1;
	});
}

/** By the definition. */
function slow(re: Float64Array, im: Float64Array): [Float64Array, Float64Array] {
	const n = re.length;
	const outRe = new Float64Array(n);
	const outIm = new Float64Array(n);
	for (let k = 0; k < n; k++) {
		for (let i = 0; i < n; i++) {
			const a = (-2 * Math.PI * ((k * i) % n)) / n;
			outRe[k] += re[i] * Math.cos(a) - im[i] * Math.sin(a);
			outIm[k] += re[i] * Math.sin(a) + im[i] * Math.cos(a);
		}
	}
	return [outRe, outIm];
}

function furthest(a: Float64Array, b: Float64Array): number {
	return a.reduce((m, x, i) => Math.max(m, Math.abs(x - b[i])), 0);
}

describe('Fft', () => {
	// even and odd powers of two take different last steps
	it.each([2, 4, 8, 16, 128, 256, 2048])('is the Fourier transform of %i points', (n) => {
		const re = noise(n, 1);
		const im = noise(n, 2);
		const [wantRe, wantIm] = slow(re, im);
		new Fft(n).forward(re, im);
		expect(furthest(re, wantRe)).toBeLessThan(1e-9);
		expect(furthest(im, wantIm)).toBeLessThan(1e-9);
	});

	it.each([8, 4096])('comes back from %i points', (n) => {
		const re = noise(n, 3);
		const im = noise(n, 4);
		const fft = new Fft(n);
		const [a, b] = [re.slice(), im.slice()];
		fft.forward(a, b);
		fft.inverse(a, b);
		expect(furthest(a, re)).toBeLessThan(1e-12);
		expect(furthest(b, im)).toBeLessThan(1e-12);
	});

	it('refuses other lengths', () => {
		expect(() => new Fft(12)).toThrow();
	});
});
