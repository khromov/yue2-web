// A section's chords as the sheet shows them: a row of places over lines of bars, and what a hand
// does to them there (stretching, moving, splitting, clearing). Beats are quarter notes from the
// section's start. Nothing here changes its arguments.

import { beatsPerBar, type ChordSpan, type Meter } from '../../model';
import {
	cutChords,
	mergeChords,
	placeChords,
	SAME,
	setChord,
	totalBeats,
	type PlacedChord
} from '../../theory/spans';

/** What a chord can be moved and stretched by: the note the meter counts in. */
export const stepOf = (meter: Meter): number => 4 / meter.unit;

const isWhole = (n: number) => Math.abs(n - Math.round(n)) < SAME;

/**
 * The chords as places to press: as long as the section, whatever is stored, and every bar without a
 * chord a place of its own. `chosen` parts an empty bar where the place chosen in it begins and ends:
 * that half of it is empty is stored nowhere.
 */
export function placesOf(
	spans: readonly ChordSpan[],
	bars: number,
	meter: Meter,
	chosen: { beat: number; beats: number } | null = null
): PlacedChord[] {
	const bar = beatsPerBar(meter);
	const total = totalBeats(spans);
	const cuts = chosen ? [chosen.beat, chosen.beat + chosen.beats] : [];
	const full = [
		...cutChords(spans, 0, bars * bar),
		...(total < bars * bar - SAME ? [{ chord: '', beats: bars * bar - total }] : [])
	];
	return placeChords(mergeNone(full)).flatMap((s) => {
		if (s.chord) return [s];
		const out: PlacedChord[] = [];
		const end = s.start + s.beats;
		for (let at = s.start; at < end - SAME;) {
			const line = (Math.floor(at / bar + SAME) + 1) * bar;
			const next = Math.min(end, line, ...cuts.filter((c) => c > at + SAME));
			out.push({ chord: '', start: at, beats: next - at });
			at = next;
		}
		return out;
	});
}

/** Neighbours without a chord as one: how they are parted is nobody's choice. */
function mergeNone(spans: readonly ChordSpan[]): ChordSpan[] {
	const out: ChordSpan[] = [];
	for (const s of spans) {
		const last = out.at(-1);
		if (last && !last.chord && !s.chord) last.beats += s.beats;
		else out.push({ ...s });
	}
	return out;
}

/** What is stored of places. */
const stored = (places: readonly ChordSpan[]): ChordSpan[] =>
	mergeNone(places.map(({ chord, beats }) => ({ chord, beats })));

// ------------------------------------------------------------------------------------ lines

/** A chord, or the part of one that lies on a line. */
export interface Cell extends PlacedChord {
	/** Which place it is, in the whole section. */
	index: number;
	/** Of the part on this line, in beats from the line's start. */
	from: number;
	to: number;
	/** Whether the chord begins on this line, and whether it ends on it. */
	begins: boolean;
	ends: boolean;
}

export interface Line {
	/** Its first bar, from 0, and how many it has. */
	bar: number;
	bars: number;
	cells: Cell[];
}

export function linesOf(
	places: readonly PlacedChord[],
	bars: number,
	meter: Meter,
	perLine: number
): Line[] {
	const bar = beatsPerBar(meter);
	return Array.from({ length: Math.ceil(bars / perLine) }, (_, i) => {
		const first = i * perLine;
		const count = Math.min(perLine, bars - first);
		const [start, end] = [first * bar, (first + count) * bar];
		return {
			bar: first,
			bars: count,
			cells: places.flatMap((p, index) => {
				const from = Math.max(p.start, start);
				const to = Math.min(p.start + p.beats, end);
				if (to - from <= SAME) return [];
				return {
					...p,
					index,
					from: from - start,
					to: to - start,
					begins: p.start >= start - SAME,
					ends: p.start + p.beats <= end + SAME
				};
			})
		};
	});
}

/** The place that holds a beat; the last one for what lies past the end. */
export function placeAt(places: readonly PlacedChord[], beat: number): number {
	return places.findLastIndex((p) => p.start <= beat + SAME);
}

/** The bars a place covers, counted from 1: [3, 3], or [3, 4] over two. */
export function barsOf(p: PlacedChord, meter: Meter): [first: number, last: number] {
	const bar = beatsPerBar(meter);
	return [
		Math.floor(p.start / bar + SAME) + 1,
		Math.max(1, Math.ceil((p.start + p.beats) / bar - SAME))
	];
}

/** The beat of its bar a place begins on, or after, from 1. */
export function beatOf(p: PlacedChord, meter: Meter): number {
	const bar = beatsPerBar(meter);
	return Math.floor(((p.start / bar + SAME) % 1) * meter.beats) + 1;
}

// ------------------------------------------------------------------------------------ a hand's work

/**
 * The end of a place moved to a beat. Longer, it covers what follows; shorter, what follows begins
 * earlier. The last one's end is the section's.
 */
export function stretched(
	places: readonly PlacedChord[],
	index: number,
	end: number,
	meter: Meter
): ChordSpan[] {
	const place = places[index];
	const next = places[index + 1];
	if (!place || !next) return stored(places);
	const step = stepOf(meter);
	// thirds of a beat can't come from here: whatever is there is brought onto the beats
	const to = Math.min(
		totalBeats(places),
		Math.max(place.start + step, Math.round(end / step) * step)
	);
	if (to > place.start + place.beats) return stored(setChord(places, place.start, to, place.chord));
	return stored(
		places.map((p, i) => {
			if (i === index) return { ...p, beats: to - p.start };
			return i === index + 1 ? { ...p, beats: p.start + p.beats - to } : p;
		})
	);
}

/** A place taken out and put in before place `to` (as counted now); the others close up. */
export function moved(places: readonly PlacedChord[], index: number, to: number): ChordSpan[] {
	const rest = places.filter((_, i) => i !== index);
	const at = to > index ? to - 1 : to;
	return stored([...rest.slice(0, at), places[index], ...rest.slice(at)]);
}

/** Before which place something let go at a beat goes: the nearest edge. */
export function edgeNear(places: readonly PlacedChord[], beat: number): number {
	const i = placeAt(places, Math.max(0, beat));
	const p = places[i];
	if (!p) return 0;
	return beat > p.start + p.beats / 2 ? i + 1 : i;
}

/** A place in two halves on the beat, the first the longer; null: it is one beat long. */
export function halved(
	places: readonly PlacedChord[],
	index: number,
	meter: Meter
): { chords: ChordSpan[]; beat: number; beats: number } | null {
	const place = places[index];
	const step = stepOf(meter);
	const steps = place ? place.beats / step : 0;
	if (steps < 2 - SAME) return null;
	// 6/8 parts in threes
	const threes = meter.unit === 8 && isWhole(steps / 6);
	const first = (threes ? steps / 2 : Math.ceil(steps / 2 - SAME)) * step;
	const beats = place.beats - first;
	return {
		chords: [
			...places.slice(0, index),
			{ chord: place.chord, beats: first },
			{ chord: place.chord, beats },
			...places.slice(index + 1)
		].map(({ chord, beats }) => ({ chord, beats })),
		beat: place.start + first,
		beats
	};
}

/**
 * A place without its chord. Within a bar the chord before it holds on, since a score can only say
 * "no chord" at a bar line; one that begins a bar leaves it empty.
 */
export function cleared(
	places: readonly PlacedChord[],
	index: number,
	meter: Meter
): { chords: ChordSpan[]; index: number } {
	const place = places[index];
	const bar = beatsPerBar(meter);
	const before = places[index - 1];
	if (before && !isWhole(place.start / bar)) {
		const longer = { chord: before.chord, beats: before.beats + place.beats };
		const chords = [...places.slice(0, index - 1), longer, ...places.slice(index + 1)];
		return { chords: stored(chords), index: index - 1 };
	}
	const chords = places.map((p, i) => ({ chord: i === index ? '' : p.chord, beats: p.beats }));
	return { chords: stored(chords), index };
}

/** The first place without a chord after one, to go on to; null: every bar has one. */
export function nextOpen(places: readonly PlacedChord[], after: number): PlacedChord | null {
	return places.find((p, i) => i > after && !p.chord) ?? null;
}

/** Whether a section has a chord at all. */
export const hasChords = (spans: readonly ChordSpan[]): boolean => spans.some((s) => s.chord);

/** Whether two rows sound the same, however they are parted. */
export function sameChords(a: readonly ChordSpan[], b: readonly ChordSpan[]): boolean {
	const [x, y] = [mergeChords(a), mergeChords(b)];
	return (
		x.length === y.length &&
		x.every((s, i) => s.chord === y[i].chord && Math.abs(s.beats - y[i].beats) < SAME)
	);
}
