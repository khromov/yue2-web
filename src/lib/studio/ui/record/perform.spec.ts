import { describe, expect, it } from 'vitest';
import { asset, clip, noise, project, section, take, track } from '../../audio/test-project';
import { linesOfTake } from '../../state/orders';
import { measureLyrics } from '../../lyrics/meter';
import type { Note } from '../../model';
import { sheetNotes, sheetOf, takeNotes, wordsFor } from './perform';

const note = (start: number, pitch = 60): Note => ({ start, length: 0.5, pitch, velocity: 0.8 });
const sound = asset(noise(20));
const [intro, verse] = [
	section(2, { kind: 'intro' }),
	section(4, {
		lyrics: 'Hold the line\nLet it go',
		chords: [
			{ chord: 'Am', beats: 8 },
			{ chord: 'F', beats: 8 }
		]
	})
];

describe('a take on the song’s bars', () => {
	// sung from the second beat of the verse's second bar; its sound begins a second (two beats) before
	const sung = take(sound.id, 1, { notes: [note(1), note(2, 62), note(5, 64), note(30)] });
	const c = clip(5, 6, sung, { sectionId: verse.id });
	const p = project([track([c])], [sound], { sections: [intro, verse] });
	const sheet = sheetOf(p, c)!;

	it('begins at the bar line before it and ends at the one after', () => {
		expect(sheet).toMatchObject({
			from: 12,
			beats: 8,
			inside: { from: 1, to: 7 },
			firstBar: 2
		});
		expect(sheet.chords).toEqual([
			{ chord: 'Am', beats: 4 },
			{ chord: 'F', beats: 4 }
		]);
	});

	it('has the notes that are heard, where they are heard', () => {
		expect(sheetNotes(p, sung, sheet).map((n) => [n.start, n.pitch])).toEqual([
			[1, 62],
			[4, 64]
		]);
		// the same place the recipes give them: the verse's beat 5 and 8
		expect(linesOfTake(p, sung.id, { first: 1, last: 1 })![0].map((n) => n.start)).toEqual([5, 8]);
	});

	it('gives corrected ones back, and those outside the clip as they were', () => {
		const back = takeNotes(p, sung, sheet, [note(1.5, 70)]);
		expect(back.map((n) => [n.start, n.pitch])).toEqual([
			[1, 60],
			[2.5, 70],
			[30, 60]
		]);
		expect(takeNotes(p, sung, sheet, sheetNotes(p, sung, sheet))).toEqual(sung.notes);
	});
});

describe('words for the notes', () => {
	const p = project([], [], { sections: [intro, verse] });
	const words = (notes: number) => wordsFor(p, measureLyrics(p), { first: 0, last: 1 }, notes);
	it('are counted against them', () => {
		expect(words(6)).toEqual({
			lines: ['Hold the line', 'Let it go'],
			syllables: 6,
			fit: 'fit'
		});
		expect([3, 8, 20].map((n) => words(n).fit)).toEqual(['crowded', 'fit', 'bare']);
		expect(wordsFor(p, measureLyrics(p), { first: 0, last: 0 }, 5).fit).toBe('none');
	});
});
