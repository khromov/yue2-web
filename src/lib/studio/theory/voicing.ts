// Chords as notes to play: for the previews in the browser, and for the lines of lines.ts. Every
// chord takes the position nearest to the one before, as a pianist's right hand does, and the
// bass goes its own way below.

import type { ChordSpan, Note } from '../model';
import { bassClass, chordClasses, parseChord } from './chords';
import { mod } from './notes';
import { placeChords } from './spans';

export interface Voicing {
	/** MIDI note, below all the others. */
	bass: number;
	/** The chord from the bottom up, in one hand's reach. */
	notes: number[];
}

export interface VoicingRange {
	/** The lowest and highest note of the chord. At least 16 semitones apart, or some find no place. */
	low: number;
	high: number;
	/** The lowest note of the bass, which stays within an octave of it. */
	bass: number;
}

/** Around middle C, where a chord is clear and a voice still has room above; the bass from E2. */
export const PREVIEW_RANGE: VoicingRange = { low: 55, high: 76, bass: 40 };

/** Every close position of a chord in a range: each of its tones at the bottom, in every octave. */
function positions(classes: readonly number[], low: number, high: number): number[][] {
	const out: number[][] = [];
	for (let bottom = low; bottom <= high; bottom++) {
		if (!classes.includes(mod(bottom, 12))) continue;
		const notes = classes.map((pc) => bottom + mod(pc - bottom, 12)).sort((a, b) => a - b);
		if (notes[notes.length - 1] <= high) out.push(notes);
	}
	return out;
}

/** Semitones the hand travels: every note of either chord to the nearest of the other. */
export function movement(a: readonly number[], b: readonly number[]): number {
	const way = (from: readonly number[], to: readonly number[]) =>
		from.reduce((sum, n) => sum + Math.min(...to.map((m) => Math.abs(m - n))), 0);
	return (way(a, b) + way(b, a)) / 2;
}

/**
 * A voicing for each chord name, null for '' and for what is no chord. The path through all of
 * them that moves least is taken, not the nearest step each time, which can run into the edge of
 * the range; of equal ones the one nearer its middle.
 */
export function voiceChords(
	names: readonly string[],
	range: VoicingRange = PREVIEW_RANGE
): (Voicing | null)[] {
	const middle = (range.low + range.high) / 2;
	const off = (notes: readonly number[]) =>
		0.15 * Math.abs(notes.reduce((a, b) => a + b, 0) / notes.length - middle);

	const chords = names.map(parseChord);
	/** For each chord its positions, each with the best cost to reach it and where from. */
	const steps: { notes: number[]; cost: number; from: number }[][] = [];
	for (const chord of chords) {
		if (!chord) continue;
		const last = steps.at(-1);
		steps.push(
			positions(chordClasses(chord), range.low, range.high).map((notes) => {
				let cost = last ? Infinity : 0;
				let from = -1;
				last?.forEach((l, i) => {
					const c = l.cost + movement(l.notes, notes);
					if (c < cost - 1e-9) [cost, from] = [c, i];
				});
				return { notes, cost: cost + off(notes), from };
			})
		);
	}
	const chosen: number[][] = [];
	let at = -1;
	for (let i = steps.length - 1; i >= 0; i--) {
		if (at < 0) at = steps[i].reduce((best, s, j) => (s.cost < steps[i][best].cost ? j : best), 0);
		chosen.unshift(steps[i][at].notes);
		at = steps[i][at].from;
	}
	const basses = voiceBass(names, range.bass);
	let n = 0;
	return chords.map((chord, i) => (chord ? { bass: basses[i]!, notes: chosen[n++] } : null));
}

/** The bass note of each chord in the octave from `low`, null where there is none. */
export function voiceBass(names: readonly string[], low = PREVIEW_RANGE.bass): (number | null)[] {
	return names.map((name) => {
		const chord = parseChord(name);
		return chord && low + mod(bassClass(chord) - low, 12);
	});
}

/** A row of chords as held notes, bass and chord in one list: the simplest thing to listen to. */
export function chordNotes(
	spans: readonly ChordSpan[],
	range: VoicingRange = PREVIEW_RANGE
): Note[] {
	const voicings = voiceChords(
		spans.map((s) => s.chord),
		range
	);
	return placeChords(spans).flatMap(({ start, beats }, i) => {
		const v = voicings[i];
		if (!v || beats <= 0) return [];
		const note = (pitch: number, velocity: number): Note => ({
			start,
			length: beats,
			pitch,
			velocity
		});
		return [note(v.bass, 0.8), ...v.notes.map((pitch) => note(pitch, 0.6))];
	});
}
