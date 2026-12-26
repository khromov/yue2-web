// A take on its way to an AI stem: its notes on the bars of the song, for the piano roll and back;
// and whether the words fit them.

import { chordRow, hasWords } from '../../make/request';
import type { LyricsReport } from '../../lyrics/meter';
import type { Run } from '../../make/jobs';
import {
	beatsPerBar,
	clipStart,
	secondsPerBeat,
	sectionStarts,
	type ChordSpan,
	type Clip,
	type Note,
	type Project,
	type Take
} from '../../model';
import { sectionAt } from '../../state/edits';
import { cutChords, SAME } from '../../theory/spans';

/** The bars a clip lies on, in quarter notes from the song's start. */
export interface Sheet {
	from: number;
	beats: number;
	/** The clip in it, from the sheet's start: notes outside it are not played. */
	inside: { from: number; to: number };
	/** Number of the first bar in its section. */
	firstBar: number;
	chords: ChordSpan[];
}

export function sheetOf(p: Project, clip: Clip): Sheet | null {
	const start = clipStart(p, clip);
	if (start === null) return null;
	const bar = beatsPerBar(p.meter);
	const section = sectionStarts(p)[Math.max(0, sectionAt(p, start))] ?? 0;
	const bars = Math.floor((start - section + SAME) / bar);
	const from = section + bars * bar;
	const end = start + clip.length;
	const beats = Math.max(1, Math.ceil((end - from - SAME) / bar)) * bar;
	return {
		from,
		beats,
		inside: { from: start - from, to: end - from },
		firstBar: bars + 1,
		chords: cutChords(chordRow(p.sections, p.meter), from, from + beats)
	};
}

/** Beats to add to a take's own count (from the start of its sound) for the sheet's. */
const shiftOf = (p: Pick<Project, 'tempo'>, take: Take, sheet: Sheet) =>
	sheet.inside.from - take.from / secondsPerBeat(p.tempo);

const isInside = (n: Note, { inside }: Sheet) =>
	n.start >= inside.from - 1e-3 && n.start < inside.to - 1e-3;

/** The notes of a take that its clip plays, counted from the sheet's start. */
export function sheetNotes(p: Pick<Project, 'tempo'>, take: Take, sheet: Sheet): Note[] {
	const shift = shiftOf(p, take, sheet);
	return take.notes
		.map((n) => ({ ...n, start: n.start + shift }))
		.filter((n) => isInside(n, sheet))
		.sort((a, b) => a.start - b.start);
}

/** All of a take's notes, with those of the sheet as they were corrected. */
export function takeNotes(
	p: Pick<Project, 'tempo'>,
	take: Take,
	sheet: Sheet,
	notes: readonly Note[]
): Note[] {
	const shift = shiftOf(p, take, sheet);
	return [
		...take.notes.filter((n) => !isInside({ ...n, start: n.start + shift }, sheet)),
		...notes.map((n) => ({ ...n, start: n.start - shift }))
	].sort((a, b) => a.start - b.start);
}

/**
 * Words against notes: a note for every syllable or a few more is what is sung well. crowded: more
 * syllables than notes, and somebody has to leave some out; bare: many notes to few syllables.
 */
export type WordsFit = 'none' | 'fit' | 'crowded' | 'bare';

export function wordsFor(
	p: Pick<Project, 'sections'>,
	lyrics: Pick<LyricsReport, 'sections'>,
	run: Run,
	notes: number
): { lines: string[]; syllables: number; fit: WordsFit } {
	const lines = p.sections
		.slice(run.first, run.last + 1)
		.flatMap((s, i) => (hasWords(s) ? (lyrics.sections[run.first + i]?.lines ?? []) : []));
	const syllables = lines.reduce((n, l) => n + l.sung, 0);
	const fit: WordsFit = !syllables
		? 'none'
		: syllables > notes * 1.1 + 1
			? 'crowded'
			: notes > syllables * 1.8 + 2
				? 'bare'
				: 'fit';
	return { lines: lines.map((l) => l.text.trim()), syllables, fit };
}
