import { describe, expect, it } from 'vitest';
import { mono, resample } from './resample';

const sine = (hz: number, rate: number, seconds: number) =>
	Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));

describe('resample', () => {
	for (const [from, to] of [
		[48000, 24000],
		[48000, 16000],
		[44100, 16000],
		[22050, 24000]
	]) {
		it(`keeps a tone and its place from ${from} to ${to}`, () => {
			const y = resample(sine(440, from, 0.5), from, to);
			const want = sine(440, to, 0.5);
			expect(y.length).toBe(want.length);
			let worst = 0;
			for (let i = 200; i < y.length - 200; i++) worst = Math.max(worst, Math.abs(y[i] - want[i]));
			expect(worst).toBeLessThan(0.003);
		});
	}

	it('takes out what the lower rate cannot hold', () => {
		const y = resample(sine(9000, 48000, 0.5), 48000, 16000);
		const loudest = y.slice(100, -100).reduce((a, b) => Math.max(a, Math.abs(b)), 0);
		expect(loudest).toBeLessThan(0.001);
	});
});

describe('mono', () => {
	it('averages the channels', () => {
		expect([...mono([Float32Array.of(1, 0), Float32Array.of(0, 0.5)])]).toEqual([0.5, 0.25]);
	});
});
