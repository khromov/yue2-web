import { expect, it } from 'vitest';
import type { Note } from '../../model';
import { notesOnLine, pitchEnds, rangeOf } from './outline';

const n = (start: number, length: number, pitch: number): Note => ({
	start,
	length,
	pitch,
	velocity: 0.8
});

it('shows an octave at least, with the notes in its middle', () => {
	const { low, high } = rangeOf([n(0, 1, 60), n(1, 1, 62)]);
	expect([high - low, low <= 58, high >= 64]).toEqual([12, true, true]);
	expect(rangeOf([n(0, 1, 50), n(1, 1, 80)])).toEqual({ low: 48, high: 82 });
	expect(rangeOf([])).toEqual({ low: 60, high: 72 });
});

it('finds the lowest and the highest, wherever they are', () => {
	expect(pitchEnds([n(0, 1, 64), n(1, 1, 50), n(2, 1, 81), n(3, 1, 60)])).toEqual({
		low: 50,
		high: 81
	});
});

it('cuts a note that is held over the end of a line', () => {
	const four = { beats: 4, unit: 4 } as const;
	const tune = [n(3, 2, 60), n(6, 1, 62)];
	expect(notesOnLine(tune, { bar: 0, bars: 1 }, four)).toEqual([
		{ index: 0, pitch: 60, from: 3, to: 4 }
	]);
	expect(notesOnLine(tune, { bar: 1, bars: 1 }, four)).toEqual([
		{ index: 0, pitch: 60, from: 0, to: 1 },
		{ index: 1, pitch: 62, from: 2, to: 3 }
	]);
});
