// Heard notes (notes.ts) to the notes of a section: seconds to beats, starts and ends to the grid,
// stray pitches into the key, the line into the octave its instrument is written in. Nothing here
// listens; all of it is quick enough to run at every change of a setting.

import { secondsPerBeat, type ChordSpan, type Note, type StemKind } from '../model';
import { chordClasses, nearestChord } from '../theory/chords';
import { keyOf, scaleClasses } from '../theory/keys';
import { LINE_RANGES, lineFor } from '../theory/lines';
import type { HeardNote } from './notes';

export interface QuantiseOptions {
	/** Quarter notes a minute. */
	tempo: number;
	/** Seconds into the recording where beat 0 lies. */
	start: number;
	/** 0: only turned into beats, 1: right on the grid. */
	strength?: number;
	/** Whether a note may start on a sixteenth, or on a third of a beat; on eighths it always may. */
	sixteenths?: boolean;
	triplets?: boolean;
	/** Pitches outside this key ("Am") move to its nearest note; null: they stay as heard. */
	key?: string | null;
	/** What is played under the notes: tones of the chord of the moment are never stray. */
	chords?: readonly ChordSpan[];
}

/** Places a note can start or end on are told apart from this much on. */
const NEAR = 1e-6;
/** How far off the grid people usually are, in beats. */
const LOOSE = 0.15;
/** What it takes to believe in a sixteenth or a third where they are allowed. */
const RARE = { sixteenth: 0.3, triplet: 0.5 };

/**
 * The notes on the grid, in quarter notes from `start`, one at a time. All starts are chosen
 * together, so that two notes never land on one place while there is room beside it; where there is
 * none (sixteenths with sixteenths off), the shorter ones are left out.
 */
export function quantise(heard: readonly HeardNote[], options: QuantiseOptions): Note[] {
	const { tempo, start, strength = 1, key = null, chords = [] } = options;
	const beat = secondsPerBeat(tempo);
	const raw = heard
		.map((h) => ({
			from: (h.start - start) / beat,
			to: (h.end - start) / beat,
			pitch: h.pitch,
			cents: h.cents,
			velocity: h.velocity
		}))
		.filter((n) => n.to > 0)
		.sort((a, b) => a.from - b.from);
	const spots = strength > 0 ? spotsFor(raw, options) : raw.map((n) => Math.max(0, n.from));
	const kept = raw
		.map((n, i) => ({ ...n, spot: spots[i] }))
		.filter((n): n is typeof n & { spot: number } => n.spot !== null);
	const mix = (was: number, grid: number) => Math.max(0, was + strength * (grid - was));
	const shortest = options.sixteenths ? 0.25 : options.triplets ? 1 / 3 : 0.5;
	const notes = kept.map((n, i): Note => {
		const from = mix(n.from, n.spot);
		const next = kept[i + 1];
		// Without a rest too short to write before the next one
		let end = endFor(n.to, n.spot + shortest, options);
		if (next && next.spot - end < shortest - NEAR && next.from - n.to < 0.25) end = next.spot;
		const to = Math.min(mix(n.to, end), next ? mix(next.from, next.spot) : Infinity);
		return {
			start: from,
			length: Math.max(MIN_LENGTH, to - from),
			pitch: key === null ? n.pitch : snapPitch(n.pitch, n.cents, key, chordAt(chords, n.spot)),
			velocity: n.velocity
		};
	});
	return oneVoice(notes);
}

const MIN_LENGTH = 0.0625;

/** The places of the grid around a beat, and what speaks against each before it is compared. */
function placesNear(
	at: number,
	{ sixteenths = false, triplets = false }: QuantiseOptions
): { at: number; rare: number }[] {
	const found: { at: number; rare: number }[] = [];
	const beat = Math.floor(at);
	for (let b = Math.max(0, beat - 1); b <= beat + 2; b++) {
		found.push({ at: b, rare: 0 }, { at: b + 0.5, rare: 0 });
		if (sixteenths) for (const p of [0.25, 0.75]) found.push({ at: b + p, rare: RARE.sixteenth });
		if (triplets) for (const p of [1, 2]) found.push({ at: b + p / 3, rare: RARE.triplet });
	}
	return found;
}

/** What it costs to move a start or an end from where it was heard to a place. */
function cost(heard: number, place: { at: number; rare: number }): number {
	return ((heard - place.at) / LOOSE) ** 2 + place.rare;
}

/** Where on the grid a note ends that was heard to end at `to`, but not before `least`. */
function endFor(to: number, least: number, options: QuantiseOptions): number {
	const heard = Math.max(to, least);
	return placesNear(heard, options)
		.filter((p) => p.at > least - NEAR)
		.reduce((a, b) => (cost(heard, b) < cost(heard, a) ? b : a)).at;
}

/** The place on the grid for each note, null for one there is no room for. */
function spotsFor(
	notes: readonly { from: number; to: number }[],
	options: QuantiseOptions
): (number | null)[] {
	interface State {
		/** The last place taken. */
		at: number;
		cost: number;
		spot: number | null;
		before: State | null;
	}
	let states: State[] = [{ at: -1, cost: 0, spot: null, before: null }];
	for (const n of notes) {
		// Leaving out costs more the longer it sounds
		const left = 4 + 10 * (n.to - n.from);
		const after: State[] = states.map((s) => ({
			at: s.at,
			cost: s.cost + left,
			spot: null,
			before: s
		}));
		for (const place of placesNear(Math.max(0, n.from), options)) {
			const { at } = place;
			let best: State | null = null;
			for (const s of states) if (s.at < at - NEAR && (!best || s.cost < best.cost)) best = s;
			if (!best) continue;
			after.push({ at, cost: best.cost + cost(n.from, place), spot: at, before: best });
		}
		// Of all that end on one place the cheapest is enough
		const cheapest = new Map<number, State>();
		for (const s of after) {
			const place = Math.round(s.at * 12);
			const known = cheapest.get(place);
			if (!known || s.cost < known.cost) cheapest.set(place, s);
		}
		const least = Math.min(...[...cheapest.values()].map((s) => s.cost));
		states = [...cheapest.values()].filter((s) => s.cost < least + 60);
	}
	const spots: (number | null)[] = [];
	let state: State = states.reduce((a, b) => (b.cost < a.cost ? b : a));
	for (; state.before; state = state.before) spots.push(state.spot);
	return spots.reverse();
}

/** Pitch classes of the chord that sounds at a beat. */
function chordAt(chords: readonly ChordSpan[], beat: number): number[] {
	let end = 0;
	for (const c of chords) {
		end += c.beats;
		if (beat < end - NEAR) {
			const found = nearestChord(c.chord);
			return found ? chordClasses(found.chord) : [];
		}
	}
	return [];
}

/**
 * The nearest pitch of a key, for one that is in neither the key nor `chord` (pitch classes); of two
 * equally near ones the one the singer leaned to (`cents`), then a tone of the chord. In minor the
 * raised seventh is no stray.
 */
export function snapPitch(
	pitch: number,
	cents: number,
	key: string,
	chord: readonly number[] = []
): number {
	const k = keyOf(key);
	const scale = scaleClasses(k);
	const allowed = new Set([...scale, ...chord]);
	if (k.mode === 'minor') allowed.add((scale[0] + 11) % 12);
	const fits = (p: number) => allowed.has(((p % 12) + 12) % 12);
	if (fits(pitch)) return pitch;
	const [up, down] = [fits(pitch + 1), fits(pitch - 1)];
	if (up && down) {
		if (Math.abs(cents) >= 10) return pitch + Math.sign(cents);
		return chord.includes((((pitch + 1) % 12) + 12) % 12) ? pitch + 1 : pitch - 1;
	}
	return up ? pitch + 1 : down ? pitch - 1 : pitch;
}

// ------------------------------------------------------------------------------------ octaves

/** Where a sung line is written, whoever sings it: the model picks the voice's own octave. */
const VOICE_RANGE = [57, 81] as const;

/** The lowest and highest note a line of this kind is written with; null: any. */
export function writtenRange(kind: StemKind): readonly [low: number, high: number] | null {
	if (kind === 'vocals' || kind === 'recording') return VOICE_RANGE;
	const line = lineFor(kind);
	return line === null || line === 'drums' ? null : LINE_RANGES[line];
}

/**
 * The whole line moved by octaves into the range its instrument is written in, and by how many.
 * Its shape stays: a line too wide for the range sticks out where that is the shortest time.
 */
export function placeOctave(
	notes: readonly Note[],
	range: readonly [low: number, high: number]
): { notes: Note[]; octaves: number } {
	const [low, high] = range;
	const middle = (low + high) / 2;
	const misfit = (octaves: number) =>
		notes.reduce((sum, n) => {
			const p = n.pitch + 12 * octaves;
			const outside = Math.max(0, low - p, p - high);
			return sum + n.length * (outside + 0.05 * Math.abs(p - middle));
		}, 0);
	let octaves = 0;
	for (let o = -5; o <= 5; o++) if (misfit(o) < misfit(octaves) - NEAR) octaves = o;
	return { notes: transpose(notes, 12 * octaves), octaves };
}

// ------------------------------------------------------------------------------------ by hand

/** Notes after a change, and where the changed one is now. */
export interface NoteEdit {
	notes: Note[];
	index: number;
}

const byStart = (a: Note, b: Note) => a.start - b.start;

/** One voice sings one note at a time: each ends where the next begins at the latest. */
export function oneVoice(notes: readonly Note[]): Note[] {
	const sorted = [...notes].sort(byStart);
	const out: Note[] = [];
	for (const [i, n] of sorted.entries()) {
		const next = sorted[i + 1];
		const length = next ? Math.min(n.length, next.start - n.start) : n.length;
		// Two at one moment: the later in the list stays
		if (length > NEAR) out.push(length === n.length ? n : { ...n, length });
	}
	return out;
}

/** The note put among the others, which make room: cut short, cut off at the front, or gone. */
export function placeNote(others: readonly Note[], note: Note): NoteEdit {
	const end = note.start + note.length;
	const rest: Note[] = [];
	for (const n of others) {
		const stop = n.start + n.length;
		if (stop <= note.start + NEAR || n.start >= end - NEAR) rest.push(n);
		else if (n.start < note.start - NEAR) rest.push({ ...n, length: note.start - n.start });
		else if (stop > end + NEAR) rest.push({ ...n, start: end, length: stop - end });
	}
	const notes = [...rest, note].sort(byStart);
	return { notes, index: notes.indexOf(note) };
}

/** All notes from one to another as one, with the pitch that sounds longest among them. */
export function joinNotes(notes: readonly Note[], first: number, last: number): NoteEdit {
	const [from, to] = first <= last ? [first, last] : [last, first];
	const joined = notes.slice(from, to + 1);
	const time = new Map<number, number>();
	for (const n of joined) time.set(n.pitch, (time.get(n.pitch) ?? 0) + n.length);
	const pitch = [...time].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
	const start = joined[0].start;
	const length = Math.max(...joined.map((n) => n.start + n.length)) - start;
	const velocity = Math.max(...joined.map((n) => n.velocity));
	return {
		notes: notes.toSpliced(from, joined.length, { start, length, pitch, velocity }),
		index: from
	};
}

/** Every note, or those at `which`, moved by semitones; within MIDI's 0 to 127. */
export function transpose(
	notes: readonly Note[],
	semitones: number,
	which?: readonly number[]
): Note[] {
	const chosen = which && new Set(which);
	return notes.map((n, i) =>
		semitones === 0 || (chosen && !chosen.has(i))
			? n
			: { ...n, pitch: Math.min(127, Math.max(0, n.pitch + semitones)) }
	);
}
