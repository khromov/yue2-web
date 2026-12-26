// What is being made, and what is to be made, place by place.

import type { Project, StemKind, Track } from '../../model';
import type { StaleReason } from '../../make/stale';
import type { Run } from '../../make/jobs';
import type { Studio } from '../../state/studio.svelte';
import type { StudioJob } from '../../state/queue.svelte';

/** What a splitter names. The others get music only by themselves. */
const SPLIT_KINDS: readonly StemKind[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];

/** Whether the stems of a new song of the band will come to a track. */
export function takesBand(p: Pick<Project, 'tracks'>, track: Track): boolean {
	const has = (t: Track) =>
		t.clips.some((c) => c.takes.some((take) => take.origin.type === 'split'));
	if (has(track)) return true;
	const same = p.tracks.filter((t) => t.kind === track.kind);
	return SPLIT_KINDS.includes(track.kind) && !same.some(has) && same[0] === track;
}

/** The job that will put something on a track in a section; null: none is under way or in line. */
export function jobOn(
	{ queue, project }: Pick<Studio, 'queue' | 'project'>,
	track: Track,
	sectionId: string | null
): StudioJob | null {
	if (sectionId === null) return null;
	const job = queue.jobFor({ sectionId, trackId: track.id });
	return job && (job.trackId !== null || job.stem !== null || takesBand(project, track))
		? job
		: null;
}

/** The last job that failed for a place, while it is in the list. */
export function failedOn(
	{ queue, project }: Pick<Studio, 'queue' | 'project'>,
	place: { trackId: string | null; run: Run }
): StudioJob | null {
	const ids = project.sections.slice(place.run.first, place.run.last + 1).map((s) => s.id);
	return (
		queue.failed.findLast(
			(j) =>
				j.projectId === project.id &&
				(j.kind === 'song' || j.kind === 'sections' || j.kind === 'stem') &&
				j.trackId === place.trackId &&
				j.sectionIds.some((id) => ids.includes(id))
		) ?? null
	);
}

export interface Change {
	/** Index of the section. */
	index: number;
	/** missing: nothing plays there; open: its end is empty; changed: what is there is out of date. */
	what: 'missing' | 'open' | 'changed';
	reasons: readonly StaleReason[];
}

/** The sections "Make what changed" is about, and why each. */
export function changesOf(
	states: readonly { silent: boolean; open: number; reasons: readonly StaleReason[] }[]
): Change[] {
	return states.flatMap(({ silent, open, reasons }, index): Change[] => {
		if (silent) return [{ index, what: 'missing', reasons: [] }];
		if (reasons.length) return [{ index, what: 'changed', reasons }];
		return open ? [{ index, what: 'open', reasons: [] }] : [];
	});
}
