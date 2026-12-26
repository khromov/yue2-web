// The lyrics as a text file: the words alone, with the sections' names, or with the chords as a
// sheet to play from.

import { beatsPerBar, sectionBeats, type Meter, type Project, type Section } from '../../model';
import { chordsByBar, cutChords } from '../../theory/spans';

export const LYRICS_STYLES = ['words', 'sections', 'chords'] as const;
export type LyricsStyle = (typeof LYRICS_STYLES)[number];

/** Bars on a line of chords. */
const ROW = 4;

/** "| Am | F | C G | C |", four bars a line; none where no chords are written. */
export function chordLines(s: Section, meter: Meter): string[] {
	const bars = chordsByBar(cutChords(s.chords, 0, sectionBeats(s, meter)), beatsPerBar(meter));
	if (!bars.some((bar) => bar.some((c) => c.chord))) return [];
	const texts = bars.map((bar) => bar.map((c) => c.chord || '–').join(' '));
	const rows: string[] = [];
	for (let i = 0; i < texts.length; i += ROW)
		rows.push(`| ${texts.slice(i, i + ROW).join(' | ')} |`);
	return rows;
}

/** `names` are the sections' names, `head` what stands above it all (left out with bare words). */
export function lyricsText(
	p: Pick<Project, 'sections' | 'meter'>,
	style: LyricsStyle,
	names: readonly string[],
	head: readonly string[]
): string {
	const blocks = p.sections.flatMap((s, i) => {
		const words = s.lyrics
			.trim()
			.split('\n')
			.map((line) => line.trimEnd());
		const sung = words.some(Boolean) ? words : [];
		if (style === 'words') return sung.length ? [sung] : [];
		return [[`[${names[i]}]`, ...(style === 'chords' ? chordLines(s, p.meter) : []), ...sung]];
	});
	const all = style === 'words' || !head.length ? blocks : [[...head], ...blocks];
	return all.map((lines) => lines.join('\n')).join('\n\n') + '\n';
}
