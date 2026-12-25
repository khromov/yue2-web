import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import { PATTERNS, patternNotes, type Pattern } from './patterns';

const FOUR = { beats: 4, unit: 4 } as const;
const C = [60, 64, 67];
const F = [65, 69, 72];
const at = (notes: Note[]) => [...new Set(notes.map((n) => n.start))];

describe('patternNotes', () => {
	it.each(PATTERNS)('%s plays each chord in its own time only, all of its notes', (pattern) => {
		const chords = [
			{ pitches: C, beats: 1.5 },
			{ pitches: [], beats: 1 },
			{ pitches: F, beats: 5.5 }
		];
		const notes = patternNotes(chords, pattern, FOUR, 120);
		const [first, last] = [notes.filter((n) => n.start < 1.5), notes.filter((n) => n.start >= 1.5)];
		const pitches = (list: Note[]) => new Set(list.map((n) => n.pitch % 12));
		expect(pitches(first)).toEqual(new Set([0, 4, 7]));
		expect(pitches(last)).toEqual(new Set([5, 9, 0]));
		for (const n of first) expect(n.start + n.length).toBeLessThanOrEqual(1.5 + 1e-9);
		// the empty one is silent, the next comes when it should
		expect(last[0].start).toBe(2.5);
		for (const n of notes) {
			expect(n.length).toBeGreaterThan(0);
			expect(n.start + n.length).toBeLessThanOrEqual(8 + 1e-9);
			expect(n.velocity).toBeGreaterThan(0.3);
			expect(n.velocity).toBeLessThanOrEqual(1);
		}
	});

	const starts = (pattern: Pattern, beats: number, meter: Parameters<typeof patternNotes>[2]) =>
		at(patternNotes([{ pitches: C, beats }], pattern, meter, 120));

	it('strikes a held chord again on every bar', () => {
		expect(starts('block', 10, FOUR)).toEqual([0, 4, 8]);
		expect(starts('block', 6, { beats: 6, unit: 8 })).toEqual([0, 3]);
	});

	it('strums from string to string, the way up lighter and backwards', () => {
		const notes = patternNotes(
			[{ pitches: [40, 47, 52, 56, 59, 64], beats: 4 }],
			'strum',
			FOUR,
			120
		);
		const down = notes.filter((n) => n.start < 1);
		expect(down.map((n) => n.pitch)).toEqual([40, 47, 52, 56, 59, 64]);
		expect(down[5].start * 0.5).toBeCloseTo(5 * 0.016, 6); // seconds, whatever the tempo
		const up = notes.filter((n) => n.start >= 1.5 && n.start < 2);
		expect(up.map((n) => n.pitch)).toEqual([64, 59, 56]);
		expect(up[0].velocity).toBeLessThan(down[0].velocity);
	});

	it('sets the bass on the strong beats, low, and the chord between', () => {
		const chord = [{ pitches: C, beats: 4, bass: 64 }];
		const notes = patternNotes(chord, 'bass-chord', FOUR, 120);
		const low = notes.filter((n) => n.pitch < 48);
		expect(low.map((n) => [n.start, n.pitch])).toEqual([
			[0, 28],
			[2, 28]
		]);
		expect(at(notes.filter((n) => n.pitch >= 48))).toEqual([1, 3]);
		const waltz = patternNotes(
			[{ pitches: C, beats: 3 }],
			'bass-chord',
			{ beats: 3, unit: 4 },
			120
		);
		expect(waltz.filter((n) => n.pitch < 48).map((n) => [n.start, n.pitch])).toEqual([[0, 36]]);
	});

	it('goes up and down an arpeggio in eighths', () => {
		const notes = patternNotes([{ pitches: [60, 64, 67, 72], beats: 4 }], 'arpeggio', FOUR, 120);
		expect(notes.map((n) => n.pitch)).toEqual([60, 64, 67, 72, 67, 64, 60, 64]);
		expect(notes.map((n) => n.start)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
	});
});
