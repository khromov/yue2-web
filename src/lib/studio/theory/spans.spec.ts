import { describe, expect, it } from 'vitest';
import {
	chordAt,
	chordsByBar,
	cutChords,
	fitChords,
	mergeChords,
	placeChords,
	setChord,
	totalBeats
} from './spans';

/** "C4 G2" as spans. */
const row = (text: string) =>
	text
		.split(' ')
		.filter(Boolean)
		.map((s) => {
			const [, chord, beats] = /^(.*?)(\d+(?:\.\d+)?)$/.exec(s)!;
			return { chord, beats: Number(beats) };
		});

describe("a section's row of chords", () => {
	it('knows what sounds when', () => {
		const spans = row('C4 G2 Am2');
		expect(placeChords(spans).map((s) => s.start)).toEqual([0, 4, 6]);
		expect([0, 3.9, 4, 6, 7.9, 8].map((b) => chordAt(spans, b))).toEqual([
			'C',
			'C',
			'G',
			'Am',
			'Am',
			''
		]);
	});

	it('has a stretch replaced, whatever lay there', () => {
		expect(setChord(row('C4 G4'), 2, 6, 'F')).toEqual(row('C2 F4 G2'));
		expect(setChord(row('C4 G4'), 4, 8, 'F')).toEqual(row('C4 F4'));
		expect(setChord(row('C4 G4'), 0, 1, 'F')).toEqual(row('F1 C3 G4'));
	});

	it('puts a chord where it was asked for in a row that ends before', () => {
		expect(setChord([], 8, 12, 'G')).toEqual(row('8 G4'));
		expect(setChord(row('C4 F4'), 12, 16, 'G')).toEqual(row('C4 F4 4 G4'));
		expect(setChord(row('C4'), 4, 8, 'G')).toEqual(row('C4 G4'));
		expect(setChord(row('C4'), 2, 8, 'G')).toEqual(row('C2 G6'));
	});

	it('is cut into bars', () => {
		expect(chordsByBar(row('C6 G2'), 4)).toEqual([row('C4'), row('C2 G2')]);
		expect(chordsByBar(row('C3 G1.5'), 3)).toEqual([row('C3'), row('G1.5')]);
		expect(cutChords(row('C4 G4'), 3, 5)).toEqual(row('C1 G1'));
	});

	it('gets longer by going round again and shorter from its end', () => {
		expect(fitChords(row('C4 G4'), 14)).toEqual(row('C4 G4 C4 G2'));
		expect(fitChords(row('C4 G4'), 6)).toEqual(row('C4 G2'));
		expect(fitChords([], 8)).toEqual([{ chord: '', beats: 8 }]);
		// Thirds of a beat don't add up exactly, and leave no crumb at the end
		const thirds = Array.from({ length: 12 }, () => ({ chord: 'C', beats: 1 / 3 }));
		expect(fitChords(thirds, 4)).toHaveLength(12);
		expect(totalBeats(fitChords(thirds, 8))).toBeCloseTo(8, 9);
	});

	it('joins neighbours without touching what it was given', () => {
		const spans = row('C4 C4 G4');
		expect(mergeChords(spans)).toEqual(row('C8 G4'));
		expect(spans).toEqual(row('C4 C4 G4'));
	});
});
