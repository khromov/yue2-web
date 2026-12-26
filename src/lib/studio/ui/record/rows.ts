// The song as rows to sing from: each line of words over its bars and chords, a few bars at a time
// where nothing is sung. Every row is a stretch of the song, one after the other without a gap, so
// that there is always one that is now.

import { fitSection, paceOf, type LyricsReport } from '../../lyrics/meter';
import {
	beatsPerBar,
	sectionBeats,
	sectionStarts,
	type Meter,
	type Note,
	type Project
} from '../../model';
import { placeChords, SAME } from '../../theory/spans';

export interface RowChord {
	chord: string;
	/** Quarter notes from the song's start. */
	from: number;
	to: number;
}

/** A piece of a line: a word with what stands before it, or what follows the last one. */
export interface RowWord {
	text: string;
	/** Quarter notes from the song's start, where the tune puts its first syllable; null: nobody knows. */
	at: number | null;
}

export interface PromptRow {
	/** The section's id and the row's number in it. */
	key: string;
	/** Index of its section. */
	section: number;
	/** The first of its section. */
	first: boolean;
	/** Quarter notes from the song's start. */
	from: number;
	to: number;
	/** Bar lines inside it, and at its start if there is one. */
	bars: number[];
	chords: RowChord[];
	/** None: nothing is sung here. */
	words: RowWord[];
}

type Song = Pick<Project, 'sections' | 'meter' | 'tempo' | 'style'>;

/** The most bars in a row without words. */
const PLAYED = 4;
/** A line that sets off this little before a bar line is that bar's: a pick-up. */
const PICK_UP = 1;

/** Where a line's row begins: at the bar it is sung in, or on its beat. */
function rowStart(start: number, bar: number): number {
	const before = Math.floor((start + SAME) / bar) * bar;
	if (start - before < SAME) return before;
	if (before + bar - start <= PICK_UP + SAME) return before + bar;
	// the band has a little of the bar for itself: still its bar
	return start - before <= bar / 2 + SAME ? before : Math.floor(start + SAME);
}

/** A stretch without words in rows of a few bars. */
function played(from: number, to: number, bar: number): [number, number][] {
	const out: [number, number][] = [];
	for (let at = from; at < to - SAME; at += PLAYED * bar)
		out.push([at, Math.min(to, at + PLAYED * bar)]);
	return out;
}

/**
 * `tunes`: the notes the singer goes by, for each section from its start; then every word has its
 * place. Where there are none the lines are laid out at an ordinary pace, and only the line is
 * known, not the word.
 */
export function promptRows(
	p: Song,
	lyrics: Pick<LyricsReport, 'sections'>,
	tunes: readonly (readonly Note[])[] = []
): PromptRow[] {
	const starts = sectionStarts(p);
	const bar = beatsPerBar(p.meter);
	const pace = paceOf(p.tempo, p.style);
	return p.sections.flatMap((s, section) => {
		const zero = starts[section];
		const end = sectionBeats(s, p.meter);
		const lines = lyrics.sections[section]?.lines ?? [];
		const melody = [...(tunes[section]?.length ? tunes[section] : s.melody)];
		const fit = fitSection({ bars: s.bars, melody }, lines, p.meter, pace);

		/** From, to, and which of the lines. */
		const spans: [number, number, number | null][] = [];
		let at = 0;
		const sung = fit?.lines ?? [];
		sung.forEach((line, i) => {
			const from = i === 0 ? rowStart(line.start, bar) : at;
			for (const [a, b] of played(at, from, bar)) spans.push([a, b, null]);
			const next = sung[i + 1];
			// lines that share a bar still have a row each
			const to = next ? Math.max(from + 0.5, rowStart(next.start, bar)) : end;
			if (from < end - SAME) spans.push([from, Math.min(end, to), i]);
			at = Math.min(end, to);
		});
		for (const [a, b] of played(at, end, bar)) spans.push([a, b, null]);

		const chords = placeChords(s.chords);
		return spans.map(([from, to, i], n): PromptRow => {
			const fitted = i === null ? null : sung[i];
			const line = fitted && lines.find((l) => l.row === fitted.row);
			return {
				key: `${s.id} ${n}`,
				section,
				first: n === 0,
				from: zero + from,
				to: zero + to,
				bars: barLines(from, to, bar).map((b) => zero + b),
				chords: chords
					.filter((c) => c.chord && c.start < to - SAME && c.start + c.beats > from + SAME)
					.map((c) => ({
						chord: c.chord,
						from: zero + Math.max(from, c.start),
						to: zero + Math.min(to, c.start + c.beats)
					})),
				words: line ? wordsOf(line, fit!.by === 'melody' ? fitted.beats : null, zero) : []
			};
		});
	});
}

function barLines(from: number, to: number, bar: number): number[] {
	const out: number[] = [];
	for (let n = Math.ceil((from - SAME) / bar); n * bar < to - SAME; n++) out.push(n * bar);
	return out;
}

/** A line cut before every word; `beats` has one entry for each of its syllables. */
function wordsOf(
	line: LyricsReport['sections'][number]['lines'][number],
	beats: readonly number[] | null,
	zero: number
): RowWord[] {
	const text = line.text;
	// a line all in brackets is counted by those; else they take no time of their own
	const allAside = !line.sung;
	let syllable = 0;
	let cut = 0;
	const out: RowWord[] = [];
	line.words.forEach((w, i) => {
		const next = line.words[i + 1];
		const end = next ? next.start : text.length;
		const counts = allAside || !w.aside;
		// one without a syllable ("в") goes with the next
		const at = beats?.length && counts ? beats[Math.min(syllable, beats.length - 1)] : null;
		out.push({ text: text.slice(cut, end), at: at === null ? null : zero + at });
		if (counts) syllable += w.syllables;
		cut = end;
	});
	if (!out.length) return [{ text: text.trim(), at: null }];
	out[0].text = out[0].text.trimStart();
	out[out.length - 1].text = out[out.length - 1].text.trimEnd();
	return out;
}

/** The row a beat lies in: the last one's for what is past the end, -1 without any. */
export function rowAt(rows: readonly Pick<PromptRow, 'from'>[], beat: number): number {
	if (!rows.length) return -1;
	return Math.max(
		0,
		rows.findLastIndex((r) => r.from <= beat + SAME)
	);
}

/** Where a beat is in a row, 0..1. */
export const shareOf = (row: Pick<PromptRow, 'from' | 'to'>, beat: number): number =>
	Math.max(0, Math.min(1, (beat - row.from) / (row.to - row.from)));

/** "3" for the third bar of a section, for the ruler. */
export const barNumber = (beat: number, sectionStart: number, meter: Meter): number =>
	Math.floor((beat - sectionStart + SAME) / beatsPerBar(meter)) + 1;

/**
 * Where the words of a line stand, so that each is over the moment it is sung: at its place where
 * there is room, pushed along by the one before it and back from the line's end where there isn't.
 * `width`: of every word as written. The words of a line whose times nobody knows just follow each
 * other. `scale` below 1: they have to be that much smaller to fit at all.
 */
export function layWords(
	words: readonly { at: number | null; width: number }[],
	row: Pick<PromptRow, 'from' | 'to'>,
	room: number
): { x: number[]; scale: number } {
	const all = words.reduce((sum, w) => sum + w.width, 0);
	const scale = all > room && all > 0 ? room / all : 1;
	const x: number[] = [];
	let end = 0;
	for (const w of words) {
		const at = w.at === null ? 0 : shareOf(row, w.at) * room;
		x.push(Math.max(end, at));
		end = x[x.length - 1] + w.width * scale;
	}
	let edge = room;
	for (let i = x.length - 1; i >= 0; i--) {
		x[i] = Math.max(0, Math.min(x[i], edge - words[i].width * scale));
		edge = x[i];
	}
	return { x, scale };
}

/** How many of a line's words have begun by a beat; words nobody has a time for go with the last. */
export function sungBy(words: readonly RowWord[], beat: number): number {
	let count = 0;
	words.forEach((w, i) => {
		if (w.at !== null && w.at <= beat + SAME) count = i + 1;
	});
	return count;
}
