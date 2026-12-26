// The notes of a take when its clip is cut or its sound is fitted another way. Take.notes counts in
// quarter notes from the start of the (fitted) sound.

import { secondsPerBeat, type Fit, type Note, type Take } from '../model';
import { SAME } from '../theory/spans';

/** Quarter notes a note must be held over a cut to be meant so. Less is a finger lifted late. */
const HELD = 0.25;
/** Beats this close are one place. Places are kept in seconds and come back a little off. */
const NEAR = 1e-3;

/**
 * The notes of a take for the part of its clip that begins at a cut: one that is held over it is
 * struck again there, or the player, which hears only what begins in a clip, would drop its end.
 * All in beats from the take's start; the clip was `from` to `to`, and no note is heard after that.
 */
export function struckAgain(notes: readonly Note[], from: number, cut: number, to: number): Note[] {
	return notes.map((n) => {
		const end = n.start + n.length;
		const over = Math.min(end, to) > cut + HELD - SAME;
		const held = n.start >= from - NEAR && n.start < cut - NEAR && over;
		return held ? { ...n, start: cut, length: end - cut } : n;
	});
}

/** A take for the part of its clip, `length` beats long, that begins so many beats into it. */
export function laterPart(t: Take, beats: number, length: number, tempo: number): Take {
	const beat = secondsPerBeat(tempo);
	const from = t.from / beat;
	const notes = struckAgain(t.notes, from, from + beats, from + length);
	return { ...t, from: t.from + beats * beat, notes };
}

/** Notes found in a sound for another fit of it: each stays on what was heard. */
export function refitNotes(
	notes: readonly Note[],
	was: Pick<Fit, 'offset' | 'rate'> | null,
	is: Pick<Fit, 'offset' | 'rate'> | null,
	tempo: number
): Note[] {
	const [a, b] = [was ?? AS_IT_IS, is ?? AS_IT_IS];
	const later = (a.offset - b.offset) / (b.rate * secondsPerBeat(tempo));
	const longer = a.rate / b.rate;
	return notes.map((n) => ({
		...n,
		start: later + n.start * longer,
		length: n.length * longer
	}));
}

const AS_IT_IS = { offset: 0, rate: 1 };
