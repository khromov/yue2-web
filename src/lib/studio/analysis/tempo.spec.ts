import { describe, expect, it } from 'vitest';
import type { ChordSpan } from '../model';
import { findTempo } from './tempo';
import { band, hit, noise, RATE, silence, sing, sound } from './test-sounds';

const chords: ChordSpan[] = 'Am F C G Dm Am E Am'.split(' ').map((chord) => ({ chord, beats: 4 }));

describe('findTempo', () => {
	for (const tempo of [82, 97.3, 120, 146]) {
		it(`finds ${tempo} beats a minute and the first of them`, () => {
			const heard = findTempo(sound(band({ tempo, chords, offset: 0.83 })));
			expect(Math.abs(heard.tempo / tempo - 1)).toBeLessThan(0.0005);
			expect(Math.abs(heard.firstBeat - 0.83)).toBeLessThan(0.01);
			expect(heard.confidence).toBeGreaterThan(0.6);
		});
	}

	it('finds the beat of drums alone, wherever they set off', () => {
		// Every eighth has a hat: the kick and the snare tell the beat
		for (const tempo of [84, 100])
			for (const offset of [0, 0.15, 0.4, 0.55]) {
				const drums = band({ tempo, chords: [{ chord: '', beats: 40 }], offset });
				const heard = findTempo(sound(drums));
				expect(heard.tempo).toBeCloseTo(tempo, 0);
				expect(Math.abs(heard.firstBeat - offset)).toBeLessThan(0.02);
			}
	});

	it('is less sure of the first beat when none is stressed', () => {
		const random = noise(2);
		const hats = silence(20);
		for (let t = 0.1; t < 19.5; t += 0.3) hit(hats, t, 0, 0.12, random);
		const drums = band({ tempo: 100, chords: [{ chord: '', beats: 32 }], offset: 0.1 });
		const [even, stressed] = [hats, drums].map((x) => findTempo(sound(x)).confidence);
		expect(even).toBeLessThan(0.7 * stressed);
	});

	it('is less sure of what changes its tempo on the way', () => {
		// Eight bars, then three a little slower: most of it is still as it was
		const first = band({ tempo: 100, chords });
		const x = silence(19.2 + 7.2 * 1.02 + 0.5);
		x.set(first.subarray(0, 19.2 * RATE));
		x.set(band({ tempo: 100, chords: chords.slice(0, 3), rate: 1.02, seed: 2 }), 19.2 * RATE);
		const steady = findTempo(sound(first)).confidence;
		const { tempo, confidence } = findTempo(sound(x));
		expect(tempo).toBeCloseTo(100, 0);
		expect(confidence).toBeLessThan(0.6 * steady);
	});

	it('offers half and double where there is one', () => {
		const { tempo, others } = findTempo(sound(band({ tempo: 90, chords })));
		expect(tempo).toBeCloseTo(90, 1);
		expect(others).toEqual([expect.closeTo(180, 1)]);
	});

	it('names a slow one at least among the others', () => {
		const heard = findTempo(sound(band({ tempo: 63, chords })));
		const near = [heard.tempo, ...heard.others].map((t) => Math.abs(t - 63));
		expect(Math.min(...near)).toBeLessThan(0.1);
	});

	it('offers the slowest tempo there is as half of what it heard', () => {
		const heard = findTempo(sound(band({ tempo: 60, chords, offset: 0.05 })));
		expect([heard.tempo, ...heard.others]).toContainEqual(expect.closeTo(60, 1));
		expect(heard.confidence).toBeLessThan(0.9);
	});

	it('is not sure of what has no beat', () => {
		const random = noise(6);
		const hiss = silence(10).map(() => 0.1 * random());
		const free = [];
		for (let t = 0.2; t < 20; t += 0.45 + 0.35 * random())
			free.push({ start: t, end: t + 0.35, pitch: 60 + Math.round(5 * random()) });
		for (const x of [hiss, sing(free, 21), silence(5), silence(0)])
			expect(findTempo(sound(x)).confidence).toBeLessThan(0.2);
	});
});
