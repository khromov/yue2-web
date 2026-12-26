// The piano roll without its picture: which rows it has, what a drag or a key does to the notes
// that are chosen, and the grid. Notes are in quarter notes from the roll's start, in the order of
// their starts. Every change gives new notes and which of them are chosen now; nothing is changed
// in place.
//
// A sung line is one note at a time, so notes that are moved push the others aside, as
// analysis/quantise.ts does. What was played with chords (a MIDI file) keeps its chords: there,
// notes may lie over each other.

import { joinNotes, placeNote, snapPitch } from '../../analysis/quantise';
import type { ChordSpan, Note } from '../../model';
import { chordClasses, nearestChord } from '../../theory/chords';
import { keyOf, scaleClasses, type Key } from '../../theory/keys';
import { mod } from '../../theory/notes';
import { chordAt, SAME } from '../../theory/spans';
import { pitchEnds } from '../song/outline';

/** Quarter notes from line to line; 0: none. */
export type Grid = 0 | 0.25 | 0.5 | 1;
export const GRIDS: readonly Grid[] = [1, 0.5, 0.25, 0];

export interface Chosen {
	notes: Note[];
	/** Indices of the chosen ones. */
	chosen: number[];
}

/** Where notes may be, quarter notes, and whether they are one voice. */
export interface Bounds {
	from: number;
	to: number;
	one: boolean;
}

/** The shortest a note can be made. */
export const SHORTEST = 0.125;

const sorted = (notes: readonly Note[]) => [...notes].sort((a, b) => a.start - b.start);
const endOf = (n: Note) => n.start + n.length;

/** Whether no two notes sound at once, but for a trace. */
export function isOneVoice(notes: readonly Note[]): boolean {
	const all = sorted(notes);
	return all.every((n, i) => i === 0 || endOf(all[i - 1]) <= n.start + 0.05);
}

/** Notes put among others; which they are now. */
function put(others: readonly Note[], own: readonly Note[], one: boolean): Chosen {
	const notes = one
		? own.reduce<Note[]>((all, n) => placeNote(all, n).notes, [...others])
		: sorted([...others, ...own]);
	return { notes, chosen: own.map((n) => notes.indexOf(n)).sort((a, b) => a - b) };
}

const parted = (notes: readonly Note[], chosen: readonly number[]) => {
	const is = new Set(chosen);
	return { own: notes.filter((_, i) => is.has(i)), others: notes.filter((_, i) => !is.has(i)) };
};

// ------------------------------------------------------------------------------------ the picture

/** The fewest rows shown: an octave and a half. */
const ROWS = 19;

/** The lowest and highest pitch to draw rows for: all notes with some room, and at least so many. */
export function rowsFor(
	notes: readonly Note[],
	around = 60,
	least = ROWS
): { low: number; high: number } {
	const ends = notes.length ? pitchEnds(notes) : { low: around, high: around };
	let low = ends.low - 4;
	let high = ends.high + 4;
	const missing = Math.max(ROWS, least) - (high - low + 1);
	if (missing > 0) {
		low -= Math.floor(missing / 2);
		high += Math.ceil(missing / 2);
	}
	return { low: Math.max(0, low), high: Math.min(127, high) };
}

export const snap = (beat: number, grid: number): number =>
	grid ? Math.round(beat / grid) * grid : beat;
const snapDown = (beat: number, grid: number): number =>
	grid ? Math.floor(beat / grid + SAME) * grid : beat;

/** Whether a pitch belongs to the key; in minor the raised seventh does too. */
export function inKey(pitch: number, key: Key): boolean {
	const scale = scaleClasses(key);
	const own = mod(pitch, 12);
	return scale.includes(own) || (key.mode === 'minor' && own === mod(scale[0] + 11, 12));
}

/** Notes that a box touches, for choosing them with it. */
export function notesIn(
	notes: readonly Note[],
	box: { from: number; to: number; low: number; high: number }
): number[] {
	return notes.flatMap((n, i) =>
		n.start < box.to && endOf(n) > box.from && n.pitch >= box.low && n.pitch <= box.high ? [i] : []
	);
}

// ------------------------------------------------------------------------------------ changes

/** The chosen notes later and higher, all by the same: as far as the roll goes. */
export function move(
	notes: readonly Note[],
	chosen: readonly number[],
	by: { beats?: number; semitones?: number },
	o: Bounds
): Chosen {
	const { own, others } = parted(notes, chosen);
	if (!own.length) return { notes: [...notes], chosen: [...chosen] };
	const first = Math.min(...own.map((n) => n.start));
	const last = Math.max(...own.map(endOf));
	const beats = Math.max(
		Math.min(0, o.from - first),
		Math.min(Math.max(0, o.to - last), by.beats ?? 0)
	);
	const semitones = Math.max(
		-Math.min(...own.map((n) => n.pitch)),
		Math.min(127 - Math.max(...own.map((n) => n.pitch)), by.semitones ?? 0)
	);
	if (Math.abs(beats) < SAME && !semitones) return { notes: [...notes], chosen: [...chosen] };
	const moved = own.map((n) => ({ ...n, start: n.start + beats, pitch: n.pitch + semitones }));
	return put(others, moved, o.one);
}

/**
 * How far a drag moves notes in time: to where the one that is held lies on the grid. One that is
 * off it stays off it until it has gone far enough to reach a line.
 */
export function dragged(held: Note, by: number, grid: number): number {
	return grid ? snap(held.start + by, grid) - snap(held.start, grid) : by;
}

/** One edge of the chosen notes further out or in; none gets shorter than the shortest. */
export function stretch(
	notes: readonly Note[],
	chosen: readonly number[],
	edge: 'start' | 'end',
	by: number,
	o: Bounds & { grid: number }
): Chosen {
	const { own, others } = parted(notes, chosen);
	const next = own.map((n): Note => {
		const end = endOf(n);
		if (edge === 'end') {
			const to = Math.min(o.to, by ? snap(end + by, o.grid) : end);
			return { ...n, length: Math.max(SHORTEST, to - n.start) };
		}
		const from = Math.min(
			end - SHORTEST,
			Math.max(o.from, by ? snap(n.start + by, o.grid) : n.start)
		);
		return { ...n, start: from, length: end - from };
	});
	// of two that are stretched into each other the later one keeps its start
	const fitted = o.one
		? next.map((n, i) => {
				const after = next[i + 1];
				return after && endOf(n) > after.start + SAME
					? { ...n, length: Math.max(SHORTEST, after.start - n.start) }
					: n;
			})
		: next;
	return put(others, fitted, o.one);
}

/** The chosen notes in two: at a beat, else each in its middle, on the grid where that is inside. */
export function split(
	notes: readonly Note[],
	chosen: readonly number[],
	grid: number,
	at?: number
): Chosen {
	const is = new Set(chosen);
	const out: Note[] = [];
	const now: number[] = [];
	notes.forEach((n, i) => {
		const inside = (beat: number) =>
			beat >= n.start + SHORTEST - SAME && beat <= endOf(n) - SHORTEST + SAME;
		const middle = n.start + n.length / 2;
		const cut = [at === undefined ? snap(middle, grid) : at, ...(at === undefined ? [middle] : [])]
			// on its edge is no cut at all
			.find(inside);
		if (!is.has(i) || cut === undefined) {
			if (is.has(i)) now.push(out.length);
			out.push(n);
			return;
		}
		now.push(out.length, out.length + 1);
		out.push({ ...n, length: cut - n.start }, { ...n, start: cut, length: endOf(n) - cut });
	});
	return { notes: sorted(out), chosen: now };
}

/** All from the first chosen note to the last as one; with one chosen, it and the next. */
export function join(notes: readonly Note[], chosen: readonly number[]): Chosen {
	if (!chosen.length) return { notes: [...notes], chosen: [] };
	const first = Math.min(...chosen);
	const last = chosen.length > 1 ? Math.max(...chosen) : first + 1;
	if (last >= notes.length) return { notes: [...notes], chosen: [...chosen] };
	const joined = joinNotes(notes, first, last);
	return { notes: joined.notes, chosen: [joined.index] };
}

export function remove(notes: readonly Note[], chosen: readonly number[]): Chosen {
	const { others } = parted(notes, chosen);
	// what comes next is chosen, so that the next key has something to work on
	const next = Math.min(Math.min(...chosen, notes.length), others.length - 1);
	return { notes: others, chosen: others.length && chosen.length ? [Math.max(0, next)] : [] };
}

/** A new note where somebody pressed: in the grid's cell, or half a beat long without one. */
export function add(
	notes: readonly Note[],
	at: { beat: number; pitch: number },
	o: Bounds & { grid: number }
): Chosen {
	const long = o.grid || 0.5;
	const start = Math.max(o.from, Math.min(o.to - long, snapDown(at.beat, o.grid)));
	const velocity = notes.length ? notes.reduce((s, n) => s + n.velocity, 0) / notes.length : 0.8;
	return put(notes, [{ start, length: long, pitch: at.pitch, velocity }], o.one);
}

/**
 * A new note behind one, as high as that, where the first gap is: no other gives way to it. As long
 * as the grid's cell, or as the gap. Where there is no gap nothing is added.
 */
export function addAfter(
	notes: readonly Note[],
	index: number,
	pitch: number,
	o: Bounds & { grid: number }
): Chosen {
	const long = o.grid || 0.5;
	const before = notes[index];
	let start = before ? endOf(before) : o.from;
	let room = 0;
	for (const n of [...notes.slice(index + 1), { start: o.to, length: 0 }]) {
		room = Math.min(o.to, n.start) - start;
		if (room >= SHORTEST - SAME) break;
		start = Math.max(start, n.start + n.length);
	}
	if (room < SHORTEST - SAME) return { notes: [...notes], chosen: before ? [index] : [] };
	const { velocity } = before ?? { velocity: 0.8 };
	return put(notes, [{ start, length: Math.min(long, room), pitch, velocity }], o.one);
}

/** Notes outside the key to its nearest one; tones of the chord of the moment are not outside. */
export function toKey(
	notes: readonly Note[],
	chosen: readonly number[],
	key: string,
	chords: readonly ChordSpan[] = []
): Chosen {
	const all = new Set(chosen.length ? chosen : notes.keys());
	const classes = (beat: number) => {
		const found = nearestChord(chordAt(chords, beat));
		return found ? chordClasses(found.chord) : [];
	};
	return {
		notes: notes.map((n, i) => {
			const pitch = all.has(i) ? snapPitch(n.pitch, 0, key, classes(n.start)) : n.pitch;
			return pitch === n.pitch ? n : { ...n, pitch };
		}),
		chosen: [...chosen]
	};
}

/** How many notes are outside the key and the chords: what toKey() would change. */
export const strays = (
	notes: readonly Note[],
	key: string,
	chords: readonly ChordSpan[] = []
): number => toKey(notes, [], key, chords).notes.filter((n, i) => n !== notes[i]).length;

/** Starts and ends onto the grid. A note keeps at least one cell of it. */
export function toGrid(notes: readonly Note[], chosen: readonly number[], grid: number): Chosen {
	const all = new Set(chosen.length ? chosen : notes.keys());
	if (!grid) return { notes: [...notes], chosen: [...chosen] };
	const { own, others } = parted(notes, [...all]);
	const next = own.map((n) => {
		const start = snap(n.start, grid);
		return { ...n, start, length: Math.max(grid, snap(endOf(n), grid) - start) };
	});
	const placed = put(others, next, isOneVoice(notes));
	return chosen.length ? placed : { ...placed, chosen: [] };
}

/** The one a key goes to from the chosen ones: the next or the one before, or the first there is. */
export function neighbour(notes: readonly Note[], chosen: readonly number[], by: 1 | -1): number {
	if (!notes.length) return -1;
	if (!chosen.length) return by > 0 ? 0 : notes.length - 1;
	const from = by > 0 ? Math.max(...chosen) : Math.min(...chosen);
	return Math.max(0, Math.min(notes.length - 1, from + by));
}

/** Whether two rolls have the same notes: then there is nothing to undo. */
export const sameNotes = (a: readonly Note[], b: readonly Note[]): boolean =>
	a.length === b.length &&
	a.every(
		(n, i) =>
			n === b[i] || (n.start === b[i].start && n.length === b[i].length && n.pitch === b[i].pitch)
	);

/** The scale of a key, for shading the rows. */
export const keyRows = (key: string) => {
	const k = keyOf(key);
	return (pitch: number) => inKey(pitch, k);
};
