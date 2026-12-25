// Which part of the song goes out, and what it and its files are called.

import { locale } from '../../../i18n/i18n.svelte';
import { cleanName } from '../../audio/export';
import type { Plan } from '../../audio/plan';
import { beatOfFrame, frameOfBeat, RATE } from '../../audio/sound';
import { laterPart } from '../../audio/take-notes';
import { exportTexts } from '../../i18n/export';
import { wholeSong, type Run } from '../../make/jobs';
import { clipStart, sectionStarts, type Project, type Take } from '../../model';
import { SAME } from '../../theory/spans';
import { runName, trackNames } from '../shared/names';

export const PARTS = ['song', 'sections', 'loop'] as const;
export type Part = (typeof PARTS)[number];

export const isWhole = (p: Pick<Project, 'sections'>, run: Run): boolean =>
	run.first <= 0 && run.last >= p.sections.length - 1;

/** The sections a stretch of beats covers, which begins and ends with one; null: it doesn't. */
export function runOfRange(
	p: Pick<Project, 'sections' | 'meter'>,
	range: { from: number; to: number } | null
): Run | null {
	if (!range) return null;
	const starts = sectionStarts(p);
	const at = (beat: number) => starts.findIndex((s) => Math.abs(s - beat) < SAME);
	const run = { first: at(range.from), last: at(range.to) - 1 };
	return run.first >= 0 && run.last >= run.first ? run : null;
}

/** What goes out of the song, or null where that part is not there: nothing selected, no loop. */
export function runOfPart(
	p: Project,
	part: Part,
	selected: Run | null,
	loop: { from: number; to: number } | null
): Run | null {
	if (part === 'song') return wholeSong(p);
	return part === 'sections' ? selected : runOfRange(p, loop);
}

/** The stretch of the song's time a run covers. */
export interface Span {
	/** Quarter notes, as the mixdown wants them; undefined: all there is. */
	range: { from: number; to: number } | undefined;
	/** Frames from the song's start. */
	from: number;
	to: number;
}

/** A run that has the last section in it goes on for as long as its last sounds ring. */
export function spanOf(p: Project, run: Run, plan: Pick<Plan, 'end' | 'tempo'>): Span {
	if (isWhole(p, run)) return { range: undefined, from: 0, to: plan.end };
	const starts = sectionStarts(p);
	const from = frameOfBeat(starts[run.first], plan.tempo);
	const end = frameOfBeat(starts[run.last + 1], plan.tempo);
	const to = run.last >= p.sections.length - 1 ? Math.max(end, plan.end) : end;
	return {
		range: { from: starts[run.first], to: beatOfFrame(to, plan.tempo) },
		from,
		to
	};
}

export const spanSeconds = (span: Span): number => (span.to - span.from) / RATE;

/**
 * A run as a song of its own: its sections, and of every clip what sounds in them, standing free. For
 * what has no range of its own (the MIDI file). The project itself for the whole song.
 */
export function onlyRun(p: Project, run: Run): Project {
	if (isWhole(p, run)) return p;
	const starts = sectionStarts(p);
	const [from, to] = [starts[run.first], starts[run.last + 1]];
	const tracks = p.tracks.map((track) => ({
		...track,
		clips: track.clips.flatMap((clip) => {
			const start = clipStart(p, clip);
			if (start === null) return [];
			const [a, b] = [Math.max(from, start), Math.min(to, start + clip.length)];
			if (b - a < SAME) return [];
			const later = (t: Take) => laterPart(t, a - start, clip.length, p.tempo);
			const takes = a > start ? clip.takes.map(later) : clip.takes;
			return { ...clip, sectionId: null, start: a - from, length: b - a, takes };
		})
	}));
	return { ...p, sections: p.sections.slice(run.first, run.last + 1), tracks };
}

// ------------------------------------------------------------------------------------ names

/** "Chorus 1", "Verse 1 to Chorus 2"; '' for the whole song. */
export const partName = (p: Pick<Project, 'sections'>, run: Run): string =>
	isWhole(p, run) ? '' : runName(p.sections, run);

/** The project with every track called what the page calls it: files are named after them. */
export function withNames(p: Project): Project {
	const names = trackNames(p.tracks);
	return { ...p, tracks: p.tracks.map((t) => ({ ...t, name: names[t.id] })) };
}

/** A file's name: the song's, which part of it, what it holds, and the ending with its dot. */
export function fileName(song: string, words: readonly string[], ending: string): string {
	const parts = [song, ...words].map(cleanName).filter(Boolean);
	return (cleanName(parts.join(', ')) || 'YuE2') + ending;
}

/** "Verse 1, Chorus 1 and Bridge"; of many, the first ones and how many more. */
export function listed(names: readonly string[], most = 3): string {
	const shown =
		names.length > most + 1
			? [...names.slice(0, most), exportTexts.t('more', { count: names.length - most })]
			: [...names];
	return new Intl.ListFormat(locale(), { type: 'conjunction' }).format(shown);
}
