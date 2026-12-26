// What stands beside the lyrics: each line's syllables, what is off about it against the lines it
// goes with, and how the section's words sit in its bars. Codes and numbers; the editor has the
// words.

import type { LyricLine, SectionFit, SectionLyrics } from '../../lyrics/meter';
import { splitLine } from '../../lyrics/suggest';
import { insideBrackets } from '../../lyrics/syllables';

/** A stretch of a line: sung, an aside in (round brackets), or a [tag]. */
export interface Piece {
	text: string;
	kind: 'sung' | 'aside' | 'tag';
}

export interface Row {
	pieces: Piece[];
	/** Syllables outside brackets, and inside; null: nothing to sing on it. */
	sung: number | null;
	aside: number;
	/**
	 * more, fewer: than the lines it goes with, by `by`; hurried: more than there is time for. null:
	 * nothing is off.
	 */
	note: { what: 'more' | 'fewer' | 'hurried'; by: number; strong: boolean } | null;
	/** It parts well in two, which would help. */
	parts: [string, string] | null;
}

/** A line of text in its stretches; `inside`: it begins within a bracket opened further up. */
export function piecesOf(text: string, inside = false): Piece[] {
	const out: Piece[] = [];
	let kind: Piece['kind'] = inside ? 'aside' : 'sung';
	const add = (char: string, as: Piece['kind']) => {
		const last = out.at(-1);
		if (last?.kind === as) last.text += char;
		else out.push({ text: char, kind: as });
	};
	for (const char of text) {
		if (char === '[' && kind === 'sung' && text.includes(']')) kind = 'tag';
		else if (char === '(' && kind === 'sung') kind = 'aside';
		add(char, kind);
		if ((char === ']' && kind === 'tag') || (char === ')' && kind === 'aside')) kind = 'sung';
	}
	return out;
}

/** By how much a line differs from what it answers to most closely. */
function offBy(l: LyricLine): number {
	const others = l.partner === null ? [l.usual] : [l.usual, l.partner];
	return others.map((n) => l.sung - n).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
}

export function rowsOf(lyrics: string, report: SectionLyrics | undefined): Row[] {
	const texts = lyrics.split('\n');
	const inside = insideBrackets(texts);
	return texts.map((text, i) => {
		const line = report?.lines.find((l) => l.row === i);
		const fit = report?.fit?.lines.find((l) => l.row === i);
		const row: Row = {
			pieces: piecesOf(text, inside[i]),
			sung: line ? line.sung : null,
			aside: line?.aside ?? 0,
			note: null,
			parts: null
		};
		if (!line?.sung) return row;
		const by = offBy(line);
		if (line.code && line.code !== 'fits') {
			const strong = line.code.startsWith('too');
			row.note = { what: by > 0 ? 'more' : 'fewer', by: Math.abs(by), strong };
			if (by > 0 && strong) row.parts = splitLine(text, line.lang);
		} else if (fit?.code === 'too-long' && report?.fit?.code !== 'too-long')
			// the section as a whole has room: it is this line that doesn't
			row.note = { what: 'hurried', by: 0, strong: true };
		return row;
	});
}

/** How a section's words sit in its bars. `bars`: how many would suit, where that helps. */
export type Verdict =
	| { code: 'fits' }
	| { code: 'roomy' | 'tight' | 'too-much'; bars: number | null }
	/** Against a tune: too few notes for the words, too many, or notes past the last bar. */
	| { code: 'few-notes' | 'many-notes' }
	| { code: 'past-end'; bars: number };

export function verdictOf(fit: SectionFit): Verdict {
	const { now, suit } = fit.bars;
	const bars = suit === now ? null : suit;
	if (fit.by === 'melody') {
		if (suit > now) return { code: 'past-end', bars: suit };
		if (fit.code === 'fits') return { code: 'fits' };
		return { code: fit.code === 'short' ? 'many-notes' : 'few-notes' };
	}
	switch (fit.code) {
		case 'fits':
			return { code: 'fits' };
		case 'short':
			return { code: 'roomy', bars };
		case 'slightly-long':
			return { code: 'tight', bars };
		case 'too-long':
			return { code: 'too-much', bars };
	}
}

/** The lyrics with a row in two. */
export function parted(lyrics: string, row: number, parts: readonly [string, string]): string {
	const rows = lyrics.split('\n');
	return [...rows.slice(0, row), ...parts, ...rows.slice(row + 1)].join('\n');
}
