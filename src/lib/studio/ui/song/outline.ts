// A section's tune as it lies closed under its chords: which pitches the outline shows, and the part
// of each note on a line of the sheet. Opened it is the piano roll (shared/PianoRoll.svelte).

import { beatsPerBar, type Meter, type Note } from '../../model';
import { SAME } from '../../theory/spans';
import type { Line } from './row';

/** The fewest semitones shown: a tune of three notes would fill the whole height otherwise. */
const LEAST_SPAN = 12;

/**
 * The lowest and the highest pitch there is. One note after the other: given to Math.min all at once,
 * more than some 120,000 of them end the page in Chromium.
 */
export function pitchEnds(notes: readonly Pick<Note, 'pitch'>[]): { low: number; high: number } {
	let [low, high] = [Infinity, -Infinity];
	for (const { pitch } of notes) {
		if (pitch < low) low = pitch;
		if (pitch > high) high = pitch;
	}
	return { low, high };
}

/** The pitches to show, both included, with a little air. */
export function rangeOf(notes: readonly Note[]): { low: number; high: number } {
	if (!notes.length) return { low: 60, high: 60 + LEAST_SPAN };
	const ends = pitchEnds(notes);
	let low = ends.low - 2;
	let high = ends.high + 2;
	const missing = LEAST_SPAN - (high - low);
	if (missing > 0) {
		low -= Math.floor(missing / 2);
		high += Math.ceil(missing / 2);
	}
	return { low, high };
}

/** A note, or the part of one that lies on a line of the sheet. */
export interface LineNote {
	index: number;
	pitch: number;
	/** Beats from the line's start. */
	from: number;
	to: number;
}

export function notesOnLine(
	notes: readonly Note[],
	line: Pick<Line, 'bar' | 'bars'>,
	meter: Meter
): LineNote[] {
	const start = line.bar * beatsPerBar(meter);
	const end = start + line.bars * beatsPerBar(meter);
	return notes.flatMap((note, index) => {
		const from = Math.max(start, note.start);
		const to = Math.min(end, note.start + note.length);
		return to - from <= SAME
			? []
			: { index, pitch: note.pitch, from: from - start, to: to - start };
	});
}
