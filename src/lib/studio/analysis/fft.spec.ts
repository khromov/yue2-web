import { describe, expect, it } from 'vitest';
import { eachSpectrum, FFT, frameCount, hann } from './fft';
import { noise } from './test-sounds';

describe('FFT', () => {
	it('is the discrete Fourier transform', () => {
		const n = 64;
		const random = noise(5);
		const x = Float64Array.from({ length: n }, random);
		const y = Float64Array.from({ length: n }, random);
		const [re, im] = [x.slice(), y.slice()];
		new FFT(n).transform(re, im);
		for (const k of [0, 1, 7, 32, 63]) {
			let [sr, si] = [0, 0];
			for (let i = 0; i < n; i++) {
				const a = (-2 * Math.PI * k * i) / n;
				sr += x[i] * Math.cos(a) - y[i] * Math.sin(a);
				si += x[i] * Math.sin(a) + y[i] * Math.cos(a);
			}
			expect(re[k]).toBeCloseTo(sr, 9);
			expect(im[k]).toBeCloseTo(si, 9);
		}
	});

	it('refuses sizes it cannot do', () => {
		expect(() => new FFT(48)).toThrow();
	});
});

describe('hann', () => {
	it('adds up to a constant when it overlaps by half', () => {
		const w = hann(16);
		for (let i = 0; i < 8; i++) expect(w[i] + w[i + 8]).toBeCloseTo(1, 12);
	});
});

describe('eachSpectrum', () => {
	it('gives a sine its amplitude at its bin, in every window but the outer ones', () => {
		const [size, hop] = [256, 64];
		const x = Float32Array.from(
			{ length: 1000 },
			(_, i) => 0.7 * Math.sin((2 * Math.PI * 20 * i) / size)
		);
		const seen: number[] = [];
		eachSpectrum(x, { size, hop }, (m, f) => {
			seen.push(f);
			if (f < 2 || f > 12) return;
			expect(m[20]).toBeCloseTo(0.7, 3);
			expect(m[24]).toBeLessThan(1e-3);
		});
		expect(seen).toEqual(Array.from({ length: frameCount(1000, hop) }, (_, i) => i));
	});

	it('centres window i on sample i * hop', () => {
		const x = new Float32Array(1024);
		x[512] = 1;
		const energy: number[] = [];
		eachSpectrum(x, { size: 128, hop: 32 }, (m) => energy.push(m.reduce((a, b) => a + b * b, 0)));
		expect(energy.indexOf(Math.max(...energy))).toBe(512 / 32);
		expect(energy[15]).toBeCloseTo(energy[17], 12);
	});
});
