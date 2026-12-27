import { describe, expect, it } from 'vitest';
import { CHROMA_RATE, chromaBetween, chromaOf } from './chroma';
import { hit, noise, pluck, silence, RATE } from './test-sounds';
import { resample } from './resample';

const listen = (x: Float32Array) => chromaOf(resample(x, RATE, CHROMA_RATE));
const strongest = (v: Float64Array, n: number) =>
	[...v.keys()]
		.sort((a, b) => v[b] - v[a])
		.slice(0, n)
		.sort((a, b) => a - b);

describe('chromaOf', () => {
	it('hears the notes of a chord, each octave as one, also under drums', () => {
		const x = silence(2);
		// F#m in first inversion, the A three octaves down
		for (const p of [45, 61, 66, 69]) pluck(x, 0, p, 1, 0.1);
		for (const p of [48, 64, 67]) pluck(x, 1, p, 1, 0.1);
		const random = noise(2);
		for (let t = 0; t < 2; t += 0.25) hit(x, t, 0.3, 0.3, random);
		const chroma = listen(x);
		expect(strongest(chromaBetween(chroma, 0.15, 0.85), 3)).toEqual([1, 6, 9]);
		expect(strongest(chromaBetween(chroma, 1.15, 1.85), 3)).toEqual([0, 4, 7]);
	});

	it('finds out how the sound is tuned, and hears the same notes in it', () => {
		const [flat, right] = [-0.4, 0].map((off) => {
			const x = silence(1);
			for (const p of [60, 64, 67]) pluck(x, 0, p + off, 1, 0.1);
			return listen(x);
		});
		expect(flat.tuning).toBeCloseTo(-0.4, 1);
		const [a, b] = [flat, right].map((c) => chromaBetween(c, 0.1, 0.9));
		for (const c of [0, 4, 7]) expect(a[c] / b[c]).toBeCloseTo(1, 0.7);
	});

	it('is silent for silence, and outside the sound', () => {
		const chroma = listen(silence(1));
		expect(chroma.data.every((v) => v === 0)).toBe(true);
		expect([...chromaBetween(chroma, 3, 4)]).toEqual(new Array(12).fill(0));
	});
});

describe('chromaBetween', () => {
	it('splits a frame at a border', () => {
		const data = new Float32Array(3 * 12);
		data[12] = 1; // C, in the second frame only
		const chroma = { data, frames: 3, rate: 1, tuning: 0 };
		expect(chromaBetween(chroma, 0.5, 1.5)[0]).toBeCloseTo(1);
		expect(chromaBetween(chroma, 0.75, 1.75)[0]).toBeCloseTo(0.75);
		expect(chromaBetween(chroma, 0.5, 2.5)[0]).toBeCloseTo(0.5);
	});
});
