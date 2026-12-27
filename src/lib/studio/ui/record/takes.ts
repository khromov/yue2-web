// What was sung, played or brought in as a file, for the list under the stage: which clips have
// some, and where the next recording goes.

import type { Run } from '../../make/jobs';
import {
	clipStart,
	sectionStarts,
	type Clip,
	type Project,
	type Take,
	type Track
} from '../../model';
import { SAME } from '../../theory/spans';

/** From a microphone or a file, not made by the model. */
export const isOwn = (t: Take): boolean =>
	t.origin.type === 'recording' || t.origin.type === 'import' || t.origin.type === 'midi';

export interface OwnClip {
	track: Track;
	clip: Clip;
	/** Quarter notes from the song's start. */
	start: number;
	/** Those of its takes that are the person's, with their number in the clip, from 1. */
	takes: { take: Take; number: number }[];
}

/** Quarter notes from and to which a run goes. */
export function runBeats(p: Pick<Project, 'sections' | 'meter'>, run: Run) {
	const starts = sectionStarts(p);
	return { from: starts[run.first] ?? 0, to: starts[run.last + 1] ?? starts[starts.length - 1] };
}

/** Clips with takes of the person's own, in the song's order; `run`: only over those sections. */
export function ownClips(p: Project, run: Run | null = null): OwnClip[] {
	const range = run && runBeats(p, run);
	return p.tracks
		.flatMap((track) => track.clips.map((clip) => ({ track, clip, start: clipStart(p, clip) })))
		.flatMap(({ track, clip, start }) => {
			if (start === null) return [];
			if (range && (start >= range.to - SAME || start + clip.length <= range.from + SAME))
				return [];
			const takes = clip.takes.flatMap((take, i) => (isOwn(take) ? [{ take, number: i + 1 }] : []));
			return takes.length ? [{ track, clip, start, takes }] : [];
		})
		.sort((a, b) => a.start - b.start);
}

/**
 * Where the model's singer sings the words under a recording that plays: both are heard. Recordings
 * onto an instrument's track are no singing, and what replaced the singer's own take is beside nobody.
 */
export function singersUnder(p: Project, { track, clip }: Pick<OwnClip, 'track' | 'clip'>): Clip[] {
	const playing = clip.takes.find((t) => t.id === clip.active);
	if (track.mute || !playing || !isOwn(playing)) return [];
	if (track.kind !== 'recording' && track.kind !== 'vocals') return [];
	const run = runUnder(p, clip);
	if (!run) return [];
	const sung = p.sections.slice(run.first, run.last + 1).filter((s) => s.lyrics.trim());
	return p.tracks
		.filter((t) => t.kind === 'vocals' && !t.mute && t !== track)
		.flatMap((t) => t.clips)
		.filter((c) => {
			const take = c.takes.find((x) => x.id === c.active);
			return take && !isOwn(take) && sung.some((s) => s.id === c.sectionId);
		});
}

/** In place of a track's id: a new one. */
export const NEW_TRACK = 'new';

/**
 * The track the next recording goes to: the one chosen, else the last one recorded to; null: a new
 * one.
 */
export function trackFor(
	p: Pick<Project, 'tracks'>,
	chosen: string | null,
	last: string | null
): string | null {
	const there = (id: string | null) => p.tracks.find((t) => t.id === id)?.id ?? null;
	if (chosen === NEW_TRACK) return null;
	return (
		there(chosen) ??
		there(last) ??
		p.tracks.findLast((t) => t.kind === 'recording' && t.clips.length)?.id ??
		null
	);
}

/** The sections a clip lies over; null: it lies behind the last one, or there are none. */
export function runUnder(p: Pick<Project, 'sections' | 'meter'>, clip: Clip): Run | null {
	const start = clipStart(p, clip);
	if (start === null) return null;
	const starts = sectionStarts(p);
	/** What only sticks out over a bar line is not in the next section. */
	const some = Math.min(0.5, clip.length / 2);
	const over = p.sections.flatMap((_, i) =>
		Math.min(starts[i + 1], start + clip.length) - Math.max(starts[i], start) >= some ? [i] : []
	);
	return over.length ? { first: over[0], last: over[over.length - 1] } : null;
}
