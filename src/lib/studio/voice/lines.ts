// From the song to the lines a voice speaks: which words of each line, where it stands, the notes
// or the chords it follows, and how long it has. Pure.

import { beatsPerBar, secondsPerBeat, type Note, type Project, type Section } from '../model';
import type { Lang } from '../lyrics/language';
import { measureLyrics } from '../lyrics/meter';
import { chordClasses, nearestChord } from '../theory/chords';
import { placeChords } from '../theory/spans';
import { voiceOf } from '../theory/tune';
import { VOICES, voiceFor } from './catalog';
import { octaveFor } from './plan';
import type { Sex, VoiceLine, Way } from './types';

export type SungSong = Pick<Project, 'sections' | 'tempo' | 'meter' | 'style'>;

export interface PlacedLine {
	sectionId: string;
	/** Which row of the section's lyrics it is. */
	row: number;
	lang: Lang;
	/** Quarter notes from the section's start, and until the next line. */
	start: number;
	length: number;
	line: VoiceLine;
	/** The same for lines that sound the same: a chorus that comes again is made once. */
	key: string;
}

/** Who sings: a woman, unless the style line asks for a man. */
export const sexOf = (style: string): Sex => (voiceOf(style).middle < 66 ? 'man' : 'woman');

/** Thousandths are enough, and keep two equal lines equal. */
const round = (x: number) => Math.round(x * 1000) / 1000 || 0;

/** What isn't sung with the line made blank, so that each word stays where it is written. */
function onlyThese(text: string, words: readonly { start: number; end: number }[]): string {
	let out = '';
	let from = 0;
	const between = (part: string) =>
		part.replace(/\[[^\]]*\]|[()（）[\]]|\p{L}|\p{N}/gu, (s) => ' '.repeat(s.length));
	for (const w of words) {
		out += between(text.slice(from, w.start)) + text.slice(w.start, w.end);
		from = w.end;
	}
	return out + between(text.slice(from));
}

/** `tunes`: what is sung in each section (state/tunes.svelte.ts), in quarter notes. */
export function linesOf(
	song: SungSong,
	tunes: readonly (readonly Note[])[],
	way: Way
): PlacedLine[] {
	const { tempo, meter, style } = song;
	const beat = secondsPerBeat(tempo);
	const sex = sexOf(style);
	const sections = song.sections.map((s, i): Section => ({ ...s, melody: [...(tunes[i] ?? [])] }));
	const report = measureLyrics({ sections, meter, tempo, style });
	const tune = way === 'sing' ? sections.flatMap((s) => s.melody.map((n) => n.pitch)) : [];
	// one for the whole song: a chorus is higher than its verse
	const octaveOf = (lang: Lang) => {
		const id = voiceFor(lang);
		return id && way === 'sing' ? octaveFor(tune, VOICES[id].middle[sex]) : 0;
	};

	return report.sections.flatMap(({ lines, fit }, i) => {
		const section = sections[i];
		if (!fit) return [];
		const all = lines.every((l) => !l.sung);
		const chords = way === 'read' ? placeChords(section.chords) : [];
		const end = section.bars * beatsPerBar(meter);
		return fit.lines.map(({ row, start }, k): PlacedLine => {
			const { text, words, lang } = lines.find((l) => l.row === row)!;
			const next = fit.lines[k + 1]?.start ?? end;
			const own = words.filter((w) => all || !w.aside);
			const seconds = (beats: number) => round((beats - start) * beat);
			const line: VoiceLine = {
				lang,
				sex,
				text: onlyThese(text, own),
				words: own.map((w) => ({ from: w.start, to: w.end, syllables: w.syllables })),
				way,
				notes: section.melody
					.filter((n) => n.start >= start - 1e-3 && n.start < next - 1e-3)
					.map((n) => ({
						at: seconds(n.start),
						long: round(n.length * beat),
						// for a reader it says when, and not how high
						midi: way === 'sing' ? n.pitch : 0
					})),
				chords: chords
					.filter((c) => c.start < next && c.start + c.beats > start)
					.flatMap((c) => {
						const known = nearestChord(c.chord);
						const at = Math.max(0, seconds(c.start));
						return known ? [{ at, classes: chordClasses(known.chord) }] : [];
					}),
				octave: octaveOf(lang),
				room: seconds(next)
			};
			return {
				sectionId: section.id,
				row,
				lang,
				start,
				length: next - start,
				line,
				key: JSON.stringify(line)
			};
		});
	});
}
