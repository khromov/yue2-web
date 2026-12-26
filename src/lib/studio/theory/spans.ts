// A section's chords as a row of spans: finding one, changing one, fitting them to another length.
// Nothing here changes its arguments.

import type { ChordSpan } from '../model';

/** Beats closer than this are the same place: thirds of a beat don't add up exactly. */
export const SAME = 1e-6;

export interface PlacedChord extends ChordSpan {
	/** Quarter notes from the start of the row. */
	start: number;
}

export function placeChords(spans: readonly ChordSpan[]): PlacedChord[] {
	let start = 0;
	return spans.map((s) => {
		const placed = { ...s, start };
		start += s.beats;
		return placed;
	});
}

export function totalBeats(spans: readonly ChordSpan[]): number {
	return spans.reduce((sum, s) => sum + s.beats, 0);
}

/** The chord that sounds at a beat; '' where there is none. */
export function chordAt(spans: readonly ChordSpan[], beat: number): string {
	let end = 0;
	for (const s of spans) {
		end += s.beats;
		if (beat < end - SAME) return s.chord;
	}
	return '';
}

/** The stretch from one beat to another, cut out of the row. */
export function cutChords(spans: readonly ChordSpan[], from: number, to: number): ChordSpan[] {
	return placeChords(spans).flatMap((s) => {
		const start = Math.max(s.start, from);
		const beats = Math.min(s.start + s.beats, to) - start;
		return beats > SAME ? [{ chord: s.chord, beats }] : [];
	});
}

/**
 * Puts a chord on a stretch; what lay under it is cut, what lies beside it stays. A row that ends
 * before the stretch has no chord up to it.
 */
export function setChord(
	spans: readonly ChordSpan[],
	from: number,
	to: number,
	chord: string
): ChordSpan[] {
	const total = totalBeats(spans);
	return [
		...cutChords(spans, 0, from),
		...(from > total + SAME ? [{ chord: '', beats: from - total }] : []),
		{ chord, beats: to - from },
		...cutChords(spans, to, total)
	];
}

/** Neighbours with one chord as one span. */
export function mergeChords(spans: readonly ChordSpan[]): ChordSpan[] {
	const out: ChordSpan[] = [];
	for (const s of spans) {
		const last = out.at(-1);
		if (last?.chord === s.chord) last.beats += s.beats;
		else out.push({ ...s });
	}
	return out;
}

/** The row cut at every bar line, a list a bar. */
export function chordsByBar(spans: readonly ChordSpan[], barBeats: number): ChordSpan[][] {
	const bars = Math.ceil(totalBeats(spans) / barBeats - SAME);
	return Array.from({ length: bars }, (_, i) => cutChords(spans, i * barBeats, (i + 1) * barBeats));
}

/** The row at another length: cut, or played over again until it is full. No chords stay none. */
export function fitChords(spans: readonly ChordSpan[], beats: number): ChordSpan[] {
	const total = totalBeats(spans);
	if (total <= SAME) return beats > SAME ? [{ chord: '', beats }] : [];
	const out: ChordSpan[] = [];
	for (let at = 0; at < beats - SAME; at += total) out.push(...cutChords(spans, 0, beats - at));
	return out;
}
