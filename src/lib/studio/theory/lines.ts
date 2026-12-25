// What an instrument would play over a section's chords: written in the score's instrument voice it
// makes the model play that instrument alone far more often than the style line does by itself
// (docs/STUDIO.md). That voice is one line, so these are one note at a time: a bass, broken chords,
// a held string note, a small melody. Drums have no notes a score could hold; theirs is a pattern
// for listening and for MIDI.
//
// Medium bass and piano go as the lines the model was measured with. All rhythm is in sixteenths.

import { beatsPerBar, type ChordSpan, type Meter, type Note, type StemKind } from '../model';
import { chordClasses, chordPitches, chordTones, parseChord, type Chord } from './chords';
import { scaleClasses, scaleNotes, type Key } from './keys';
import { mod, noteClass } from './notes';
import { chordAt, chordsByBar, placeChords, SAME } from './spans';
import { voiceChords } from './voicing';

export const DENSITIES = ['sparse', 'medium', 'busy'] as const;
export type Density = (typeof DENSITIES)[number];

export const LINE_KINDS = ['bass', 'piano', 'guitar', 'keys', 'strings', 'lead'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/** The lowest and highest MIDI note each line keeps to. */
export const LINE_RANGES: Record<LineKind, readonly [low: number, high: number]> = {
	bass: [41, 63],
	piano: [64, 90],
	guitar: [45, 72],
	keys: [60, 88],
	strings: [60, 81],
	lead: [64, 84]
};

/** The line that suits a track; null: none does (a voice, a recording), 'drums' for writeDrums. */
export function lineFor(kind: StemKind): LineKind | 'drums' | null {
	if (kind === 'drums') return 'drums';
	if (kind === 'other') return 'keys';
	return (LINE_KINDS as readonly string[]).includes(kind) ? (kind as LineKind) : null;
}

/** The beats one feels, in sixteenths: 4 4 4 4 in 4/4, 6 6 in 6/8, 4 4 6 in 7/8. */
export function pulsesOf(meter: Meter): number[] {
	if (meter.unit === 4) return Array.from({ length: meter.beats }, () => 4);
	if (meter.beats % 3 === 0) return Array.from({ length: meter.beats / 3 }, () => 6);
	const pairs = Array.from({ length: Math.floor(meter.beats / 2) }, () => 4);
	if (meter.beats % 2) pairs[pairs.length - 1] += 2;
	return pairs;
}

/** One chord within one bar. */
interface Cell {
	chord: Chord;
	/** Quarter notes from the section's start. */
	start: number;
	/** In sixteenths; may be a fraction. */
	length: number;
	/** The chord from the bottom up, near the one before; its bass below. */
	notes: number[];
	bass: number;
	/** The bass of the next cell, when it is another. */
	nextBass: number | null;
}

/** [sixteenths from the cell's start, length, pitch] */
type Hit = [at: number, length: number, pitch: number];

function cells(chords: readonly ChordSpan[], meter: Meter, low: number, high: number): Cell[] {
	const bar = beatsPerBar(meter);
	const placed = chordsByBar(chords, bar).flatMap((row, i) =>
		placeChords(row).map((c) => ({ ...c, start: i * bar + c.start }))
	);
	const names = placed.map((p) => p.chord);
	const voicings = voiceChords(names, { low, high, bass: LINE_RANGES.bass[0] });
	return placed.flatMap(({ chord, start, beats }, i) => {
		const v = voicings[i];
		if (!v) return [];
		const next = voicings[i + 1]?.bass ?? null;
		return {
			chord: parseChord(chord)!,
			start,
			length: beats * 4,
			notes: v.notes,
			bass: v.bass,
			nextBass: next === v.bass ? null : next
		};
	});
}

/** A steady run of notes of one length over a cell, the pitch by its number. */
function run(cell: Cell, step: number, pitch: (i: number) => number): Hit[] {
	const out: Hit[] = [];
	for (let i = 0; i * step < cell.length - SAME; i++)
		out.push([i * step, Math.min(step, cell.length - i * step), pitch(i)]);
	return out;
}

/** Up and down again: 0 1 2 1 0 1 …; in three-part pulses 0 1 2 0 1 2. */
function wave(i: number, notes: number, threes: boolean): number {
	if (threes && notes === 3) return i % 3;
	const around = 2 * (notes - 1);
	return notes - 1 - Math.abs(notes - 1 - (i % around));
}

/**
 * The bass by pulses of 4 or 6 sixteenths, one after the other: lengths with r for the root, f the
 * fifth, o the octave. Medium in four is what the model was measured with.
 */
const BASS: Record<'medium' | 'busy', Record<4 | 6, readonly string[]>> = {
	medium: { 4: ['4r', '2r 2r', '4f', '4r'], 6: ['4r 2r', '4f 2r'] },
	busy: { 4: ['2r 2r', '2o 2r', '2f 2f', '2r 1o 1f'], 6: ['2r 2r 2f', '2o 2f 2r'] }
};

function bassLine(cell: Cell, density: Density, meter: Meter, scale: readonly number[]): Hit[] {
	const { bass, chord, length, nextBass } = cell;
	if (density === 'sparse') return [[0, length, bass]];
	const classes = chordClasses(chord);
	// Over another bass the chord's own root answers, else its fifth
	const answer = chord.bass ? classes[0] : classes[2];
	const fifth = bass + mod(answer - bass, 12);
	const tones: Record<string, number> = {
		r: bass,
		f: fifth,
		o: bass + 12 <= 57 ? bass + 12 : fifth
	};
	const pulses = pulsesOf(meter);
	const out: Hit[] = [];
	let at = 0;
	for (let p = 0; at < length - SAME; p++) {
		const figures = BASS[density][pulses[p % pulses.length] === 6 ? 6 : 4];
		for (const [long, tone] of figures[p % figures.length].split(' ')) {
			if (at >= length - SAME) break;
			out.push([at, Math.min(Number(long), length - at), tones[tone]]);
			at += Number(long);
		}
	}
	// Busy lines step into the next chord
	const last = out[out.length - 1];
	if (density === 'busy' && nextBass !== null && out.length > 2)
		last[2] =
			[-2, 2, -1, 1]
				.map((d) => nextBass + d)
				.find((n) => scale.includes(mod(n, 12)) && n >= LINE_RANGES.bass[0]) ?? nextBass + 1;
	return out;
}

function brokenChord(
	kind: 'piano' | 'guitar' | 'keys',
	cell: Cell,
	density: Density,
	threes: boolean
): Hit[] {
	const step = density === 'sparse' ? (threes ? 6 : 4) : density === 'medium' ? 2 : 1;
	const { notes, length } = cell;
	if (kind === 'guitar') {
		// The thumb on the root and the fifth, the fingers above it
		const low = chordPitches({ ...cell.chord, bass: null }, LINE_RANGES.guitar[0]);
		const thumb = [cell.bass < LINE_RANGES.guitar[0] ? cell.bass + 12 : cell.bass, low[2]];
		const fingers = threes ? [1, 2] : [notes.length - 1, 1, notes.length - 1];
		const around = fingers.length + 1;
		return run(cell, step, (i) =>
			i % around ? notes[fingers[(i % around) - 1]] : thumb[(i / around) % 2]
		);
	}
	if (kind === 'keys') {
		if (density === 'sparse') return [[0, length, notes[notes.length - 1]]];
		const up = [...notes, notes[0] + 12];
		if (density === 'busy' || threes) return run(cell, step, (i) => up[i % up.length]);
		// 3+3+2, over and over
		const out: Hit[] = [];
		for (let at = 0, i = 0; at < length - SAME; at += [3, 3, 2][i % 3], i++)
			out.push([at, Math.min([3, 3, 2][i % 3], length - at), up[i % up.length]]);
		return out;
	}
	const row = density === 'busy' ? [...notes, notes[0] + 12] : notes;
	return run(cell, step, (i) => row[wave(i, row.length, threes)]);
}

/** The tone of a chord nearest to a pitch, within a range; of two the higher when going up. */
function nearestTone(
	classes: readonly number[],
	to: number,
	[low, high]: readonly [number, number]
) {
	let best = -1;
	for (let n = low; n <= high; n++)
		if (classes.includes(mod(n, 12)) && (best < 0 || Math.abs(n - to) <= Math.abs(best - to)))
			best = n;
	return best;
}

function stringLine(all: readonly Cell[], density: Density, threes: boolean): Hit[][] {
	const range = LINE_RANGES.strings;
	let at = 71;
	return all.map((cell) => {
		// The third or the seventh tells the chord; the held line goes to the nearest of its tones
		const classes = chordClasses(cell.chord);
		const first = nearestTone(classes, at, range);
		at = first;
		if (density === 'sparse' || cell.length < 4) return [[0, cell.length, first]];
		if (density === 'busy')
			return run(
				cell,
				2,
				(i) => cell.notes[wave(Math.floor(i / (threes ? 3 : 2)), cell.notes.length, false)]
			);
		// Halfway a step to the next tone below, or above at the bottom of the range
		const others = classes.filter((pc) => pc !== mod(first, 12));
		const second = nearestTone(others, first - 3 < range[0] ? first + 3 : first - 3, range);
		at = second;
		const half =
			threes && cell.length % 6 === 0 && cell.length > 6 ? 6 : Math.ceil(cell.length / 8) * 4;
		return half >= cell.length
			? [[0, cell.length, first]]
			: [
					[0, half, first],
					[half, cell.length - half, second]
				];
	});
}

// ------------------------------------------------------------------------------------ a melody

/** The same numbers for the same seed, in every browser (mulberry32). */
function dice(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** One pulse of a melody: lengths, a rest below zero. */
const FIGURES: Record<Density, Record<4 | 6, readonly (readonly number[])[]>> = {
	sparse: { 4: [[4], [4], [-4], [2, 2]], 6: [[6], [6], [-6], [4, 2]] },
	medium: { 4: [[4], [2, 2], [3, 1], [2, 2], [-2, 2]], 6: [[6], [4, 2], [2, 2, 2], [-2, 2, 2]] },
	busy: {
		4: [
			[2, 2],
			[2, 1, 1],
			[1, 1, 2],
			[1, 1, 1, 1]
		],
		6: [
			[2, 2, 2],
			[1, 1, 2, 2],
			[2, 2, 1, 1]
		]
	}
};

interface Beat {
	/** In sixteenths, below zero a rest. */
	length: number;
	/** Where the line goes: steps of the scale, or thirds from beat to beat. */
	step: number;
}

/**
 * A little tune: one bar's idea, an answer, the idea again over the chords that are there then, and
 * a long note to breathe on. Chord tones on the beats, steps of the scale between them.
 */
function leadLine(
	chords: readonly ChordSpan[],
	key: Key,
	meter: Meter,
	density: Density,
	seed: number
): Note[] {
	const random = dice(seed);
	const range = LINE_RANGES.lead;
	const pulses = pulsesOf(meter);
	const bar = beatsPerBar(meter);
	const bars = chordsByBar(chords, bar);

	const idea = (): Beat[][] =>
		pulses.map((pulse) => {
			const figures = FIGURES[density][pulse === 6 ? 6 : 4];
			const figure = figures[Math.floor(random() * figures.length)];
			return figure.map((length) => ({ length, step: Math.floor(random() * 5) - 2 }));
		});
	const first = idea();
	// The idea has to begin with a note, or there is nothing to recognise
	first[0] = first[0].map((b, i) => (i ? b : { ...b, length: Math.abs(b.length) }));
	const answer = idea();
	const form = [first, answer, first, null];

	const out: Note[] = [];
	let pitch = 72;
	bars.forEach((row, b) => {
		const last = b === bars.length - 1;
		const plan = last ? null : form[b % 4];
		let at = 0;
		const play = (length: number, step: number, onBeat: boolean) => {
			const chord = parseChord(chordAt(row, at / 4));
			if (chord) {
				const classes = chordClasses(chord);
				if (onBeat)
					pitch = nearestTone(last && !at ? classes.slice(0, 1) : classes, pitch + 2 * step, range);
				else pitch = stepIn(scaleOver(key, chord), pitch, step || 1, range);
				out.push({
					start: b * bar + at / 4,
					length: length / 4,
					pitch,
					velocity: onBeat ? 0.8 : 0.65
				});
			}
			at += length;
		};
		if (!plan) {
			// A long note, as far as its chord goes, and air after it
			const hold = Math.min((row[0]?.beats ?? bar) * 4, Math.max(bar * 4 - pulses.at(-1)!, 4));
			play(hold, last ? 0 : -1, true);
			return;
		}
		for (const figure of plan) {
			figure.forEach(({ length, step }, i) => {
				if (length < 0) at -= length;
				else play(length, step, i === 0);
			});
		}
	});
	return out;
}

/**
 * The key's scale bent to a chord: over E in A minor G# takes the place of G, its letter's. Without
 * a chord it is the key's own.
 */
export function scaleOver(key: Key, chord: Chord | null): number[] {
	const own = scaleClasses(key);
	if (!chord) return own;
	const foreign = chordTones(chord).filter((t) => !own.includes(noteClass(t)!));
	return [...scaleNotes(key).filter((n) => !foreign.some((f) => f[0] === n[0])), ...foreign].map(
		(n) => noteClass(n)!
	);
}

function stepIn(
	scale: readonly number[],
	from: number,
	steps: number,
	[low, high]: readonly [number, number]
) {
	let pitch = from;
	let way = Math.sign(steps);
	for (let left = Math.abs(steps); left > 0;) {
		if (pitch + way < low || pitch + way > high) way = -way;
		pitch += way;
		if (scale.includes(mod(pitch, 12))) left--;
	}
	return pitch;
}

// ------------------------------------------------------------------------------------ the lines

export interface LineOptions {
	key: Key;
	meter: Meter;
	/** 'medium' when absent. */
	density?: Density;
	/** Another number, another tune: the lead's only. */
	seed?: number;
}

/** A line over a section's chords, one note at a time; it rests where there is no chord. */
export function writeLine(
	kind: LineKind,
	chords: readonly ChordSpan[],
	{ key, meter, density = 'medium', seed = 1 }: LineOptions
): Note[] {
	if (kind === 'lead') return leadLine(chords, key, meter, density, seed);
	// The chord's place on each instrument, before octaves are added on top
	const hand = {
		bass: [55, 76],
		piano: [64, 81],
		guitar: [55, 72],
		keys: [60, 76],
		strings: [62, 79]
	};
	const [low, high] = hand[kind];
	const all = cells(chords, meter, low, high);
	const threes = pulsesOf(meter).every((p) => p === 6);
	const scale = scaleClasses(key);
	const strings = kind === 'strings' ? stringLine(all, density, threes) : [];
	return all.flatMap((cell, i) => {
		const hits =
			kind === 'bass'
				? bassLine(cell, density, meter, scale)
				: kind === 'strings'
					? strings[i]
					: brokenChord(kind, cell, density, threes);
		return hits.map(([at, length, pitch]) => ({
			start: cell.start + at / 4,
			length: length / 4,
			pitch,
			velocity: at % (threes ? 6 : 4) === 0 ? 0.8 : 0.65
		}));
	});
}

/** General MIDI's drum notes, those the patterns use. */
export const GM_DRUMS = {
	kick: 36,
	stick: 37,
	snare: 38,
	hat: 42,
	openHat: 46,
	lowTom: 45,
	midTom: 47,
	highTom: 50,
	crash: 49
} as const;

/** A beat for listening: kick and snare by the meter, a crash to begin with, a fill to end on. */
export function writeDrums(
	bars: number,
	meter: Meter,
	{ density = 'medium', fill = true }: { density?: Density; fill?: boolean } = {}
): Note[] {
	const pulses = pulsesOf(meter);
	const bar = beatsPerBar(meter);
	const out: Note[] = [];
	const hit = (beat: number, drum: keyof typeof GM_DRUMS, velocity: number) =>
		out.push({ start: beat, length: 0.25, pitch: GM_DRUMS[drum], velocity });
	const starts = pulses.map((_, i) => pulses.slice(0, i).reduce((a, b) => a + b, 0) / 4);
	const hat = density === 'sparse' ? 0 : density === 'medium' ? 0.5 : 0.25;

	for (let b = 0; b < bars; b++) {
		const at = b * bar;
		const filling = fill && bars > 1 && b === bars - 1;
		pulses.forEach((pulse, p) => {
			const beat = at + starts[p];
			const long = pulse / 4;
			if (filling && p > 0 && p === pulses.length - 1) {
				const toms = ['snare', 'highTom', 'midTom', 'lowTom'] as const;
				for (let i = 0; i < pulse; i++)
					hit(beat + i / 4, toms[Math.floor((i * 4) / pulse)], 0.7 + i / 40);
				return;
			}
			// Kick on the first beat and the odd ones after it, snare between; a waltz answers twice
			const strong = pulses.length === 3 ? p === 0 : p % 2 === 0;
			if (density === 'sparse' && pulses.length === 4) {
				if (p === 0) hit(beat, 'kick', 0.85);
				if (p === 2) hit(beat, 'stick', 0.7);
			} else if (strong) hit(beat, 'kick', p ? 0.75 : 0.9);
			else hit(beat, density === 'sparse' ? 'stick' : 'snare', pulses.length === 3 ? 0.6 : 0.8);
			if (density === 'busy' && strong && p > 0) hit(beat + 0.5, 'kick', 0.65);
			if (b === 0 && p === 0) hit(beat, 'crash', 0.7);
			else hit(beat, 'hat', 0.6);
			for (let t = hat; hat && t < long - SAME; t += hat)
				hit(beat + t, 'hat', t % 0.5 ? 0.35 : 0.45);
		});
	}
	return out.sort((x, y) => x.start - y.start || x.pitch - y.pitch);
}
