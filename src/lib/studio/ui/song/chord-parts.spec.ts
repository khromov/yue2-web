import { expect, it } from 'vitest';
import { parseChord } from '../../theory/chords';
import { keyOf } from '../../theory/keys';
import { startingChord, tonesOf, withBass, withQuality, withRoot } from './chord-parts';

const C = keyOf('C');

it('starts from the chord there is, or the key’s own', () => {
	expect(startingChord('F#m7', C)).toEqual(parseChord('F#m7'));
	expect(startingChord('', keyOf('Am'))).toEqual({ root: 'A', quality: 'm', bass: null });
});

it('changes one part and keeps the others', () => {
	expect(withRoot(parseChord('Am7')!, 5, C)).toBe('Fm7');
	expect(withRoot(parseChord('C/E')!, 7, C)).toBe('G/B');
	expect(withRoot(parseChord('C')!, 10, keyOf('F'))).toBe('Bb');
	expect(withQuality(parseChord('C/E')!, 'maj7')).toBe('Cmaj7/E');
	expect(withBass(parseChord('Bb')!, 2, C)).toBe('Bb/D');
	expect(withBass(parseChord('C')!, 7, C)).toBe('C/G');
	expect(withBass(parseChord('C/G')!, null, C)).toBe('C');
	expect(withBass(parseChord('C/G')!, 0, C)).toBe('C');
});

it('knows the keys that sound', () => {
	const { tones, bass } = tonesOf(parseChord('Am/G')!);
	expect([...tones].sort((a, b) => a - b)).toEqual([0, 4, 7, 9]);
	expect(bass).toBe(7);
});
