import { describe, expect, it } from 'vitest';
import type { ChordSpan } from '../model';
import { findKey } from './detect-key';
import { band, silence, sound } from './test-sounds';

const song = (names: string): ChordSpan[] => names.split(' ').map((chord) => ({ chord, beats: 2 }));

describe('findKey', () => {
	for (const [key, chords] of [
		['C', 'C F G C Am F G C'],
		['Am', 'Am Dm E Am F Dm E Am'],
		['Bb', 'Bb Eb F Bb Gm Eb F Bb'],
		['F#m', 'F#m Bm C# F#m D Bm C# F#m']
	]) {
		it(`names ${key}`, () => {
			const heard = findKey(sound(band({ tempo: 120, chords: song(chords) })));
			expect(heard.key).toBe(key);
			expect(heard.confidence).toBeGreaterThan(0.4);
			expect(heard.ranking).toHaveLength(24);
		});
	}

	it('is not sure of a loop that is in the relative key as well', () => {
		for (const chords of ['Am F C G', 'C G Am F', 'Cm Ab Eb Bb', 'F#m D A E']) {
			const loop = findKey(sound(band({ tempo: 110, chords: song(`${chords} ${chords}`) })));
			expect(loop.confidence).toBeLessThan(0.7);
			// Both are there to choose from
			const [first, second] = loop.ranking.map((k) => k.key);
			expect(first.endsWith('m')).toBe(!second.endsWith('m'));
		}
		const clear = findKey(sound(band({ tempo: 110, chords: song('Am Dm E Am F Dm E Am') })));
		expect(clear.confidence).toBeGreaterThan(0.85);
	});

	it('is not sure of silence', () => {
		expect(findKey(sound(silence(1))).confidence).toBe(0);
	});
});
