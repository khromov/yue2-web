import { expect, it } from 'vitest';
import { beginsChord, readTyped } from './typed';

it('reads one chord, or a row of them', () => {
	expect(readTyped(' am7 ')).toEqual({ chords: ['Am7'], unknown: null });
	expect(readTyped('Am F  C/E, G')).toEqual({ chords: ['Am', 'F', 'C/E', 'G'], unknown: null });
	expect(readTyped('| Am | F G |').chords).toEqual(['Am', 'F', 'G']);
});

it('takes the nearest chord the model knows, and an empty place', () => {
	expect(readTyped('C9').chords).toEqual(['C7']);
	expect(readTyped('Am - N.C. G').chords).toEqual(['Am', '', '', 'G']);
	expect(readTyped('  ').chords).toEqual(['']);
});

it('says what it can’t read, and changes nothing then', () => {
	expect(readTyped('Am xyz G')).toEqual({ chords: [], unknown: 'xyz' });
});

it('knows the keys that begin a chord', () => {
	expect(['a', 'G', 'h', 'i', 'Enter', '1'].map(beginsChord)).toEqual([
		true,
		true,
		true,
		false,
		false,
		false
	]);
});
