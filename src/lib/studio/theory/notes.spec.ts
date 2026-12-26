import { describe, expect, it } from 'vitest';
import { noteAt, noteClass, pitchName, plainNoteAt, spellClass } from './notes';

describe('note names', () => {
	it('reads every spelling of a sound', () => {
		expect(['C', 'B#', 'Dbb'].map(noteClass)).toEqual([0, 0, 0]);
		expect(['F#', 'G♭', 'e', 'Cb', 'F##'].map(noteClass)).toEqual([6, 6, 4, 11, 7]);
		expect(['H', '', 'C#b', 'C###', 'Cm'].map(noteClass)).toEqual([null, null, null, null, null]);
	});

	it('names the places on the line of fifths', () => {
		expect([-8, -2, -1, 0, 5, 6, 12, 13].map(noteAt)).toEqual([
			'Fb',
			'Bb',
			'F',
			'C',
			'B',
			'F#',
			'B#',
			'F##'
		]);
		expect([13, 25, -9, -21].map(plainNoteAt)).toEqual(['G', 'G', 'A', 'A']);
	});

	it("spells the black keys as the model's scores do in a key", () => {
		const names = (signature: number) =>
			[1, 3, 6, 8, 10].map((pc) => spellClass(pc, signature)).join(' ');
		expect(names(0)).toBe('C# D# F# G# Bb');
		expect(names(1)).toBe('C# D# F# G# A#');
		expect(names(-2)).toBe('C# Eb F# Ab Bb');
		expect(names(-5)).toBe('Db Eb Gb Ab Bb');
		// The seventh of G# minor is a double sharp there, and B in Db is a Cb
		expect(spellClass(7, 5)).toBe('F##');
		expect(spellClass(11, -5)).toBe('Cb');
	});

	it('gives a note its octave, across the C as well', () => {
		expect([60, 61, 59, 21].map((p) => pitchName(p))).toEqual(['C4', 'C#4', 'B3', 'A0']);
		expect(pitchName(60, 7)).toBe('B#3');
		expect(pitchName(59, -7)).toBe('Cb4');
	});
});
