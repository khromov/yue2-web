// What the go key of the tab is for: the first song, what has changed since, or once more. And what
// it can't put right: a stem somebody chose themselves stays when the band is made again.

import type { Run } from '../../make/jobs';
import { renewable, staleClips, staleReasons, type StaleReason } from '../../make/stale';
import { hashSection, type Clip, type Project, type Take, type Track } from '../../model';
import { activeTake } from '../../make/takes';
import type { Refusal } from '../../state/orders';
import type { SongOptions, Queue } from '../../state/queue.svelte';

export type Go =
	| { what: 'first' }
	/** Another take of the sections that are selected; `run` null: of the whole song. */
	| { what: 'again'; run: Run | null }
	/** `sections`: how many of them; they are made in `runs`. */
	| { what: 'changed'; runs: readonly Run[]; sections: number };

export function goOf(p: Project, pending: readonly Run[], selected: Run | null = null): Go {
	if (!p.songs.some((s) => s.kind === 'band')) return { what: 'first' };
	const all = p.sections.length;
	const runs = renewable(p, pending);
	const sections = runs.reduce((sum, r) => sum + r.last - r.first + 1, 0);
	if (!sections) {
		const some = selected && selected.last - selected.first + 1 < all;
		return { what: 'again', run: some ? selected : null };
	}
	// all of it has: that is a song of its own
	return sections === all ? { what: 'first' } : { what: 'changed', runs, sections };
}

/**
 * Why the key can't be pressed: nothing of what it makes can be made now. A song too long to be made
 * at once can still have the sections made that have changed.
 */
export function whyNotGo(
	queue: Pick<Queue, 'whyNot' | 'songOrder' | 'sectionsOrder'>,
	go: Go,
	o: SongOptions = {}
): Refusal | null {
	const runs = go.what === 'changed' ? go.runs : go.what === 'again' && go.run ? [go.run] : null;
	if (!runs) return queue.whyNot(queue.songOrder(o));
	const each = runs.map((run) => queue.whyNot(queue.sectionsOrder(run, o)!));
	return each.includes(null) ? null : each[0];
}

// ------------------------------------------------------------------------------------ own choices

/** A stem the person chose, made alone, that still has what its section was before. */
export interface Behind {
	track: Track;
	clip: Clip;
	take: Take;
	/** Index of its section. */
	index: number;
	reasons: readonly StaleReason[];
	/** The newest of its other takes that suits the section as it is now. */
	fresh: Take | null;
}

/** Those the go key leaves as they are, in the song's order. */
export function behindOf(p: Project, go: Go): Behind[] {
	const made = go.what === 'changed' ? go.runs : [];
	const byGo = (index: number) => made.some((r) => index >= r.first && index <= r.last);
	return p.tracks
		.flatMap((track) =>
			track.clips.flatMap((clip): Behind[] => {
				const take = activeTake(clip);
				const index = p.sections.findIndex((s) => s.id === clip.sectionId);
				if (take?.origin.type !== 'solo' || byGo(index)) return [];
				const reasons = staleReasons(p, track, clip);
				if (!reasons.length) return [];
				const suits = (t: Take) =>
					t.madeFor !== null && !staleReasons(p, track, { ...clip, active: t.id }).length;
				return [{ track, clip, take, index, reasons, fresh: clip.takes.findLast(suits) ?? null }];
			})
		)
		.sort((a, b) => a.index - b.index);
}

/** "Keep it": the take is right for its section as that is now. Another change is another question. */
export function acceptTake(p: Project, clipId: string): Project {
	const change = (madeFor: (track: Track, clip: Clip) => string | null): Project => ({
		...p,
		tracks: p.tracks.map((track) => {
			const clip = track.clips.find((c) => c.id === clipId);
			if (!clip) return track;
			const takes = clip.takes.map((t) =>
				t.id === clip.active ? { ...t, madeFor: madeFor(track, clip) } : t
			);
			return { ...track, clips: track.clips.map((c) => (c === clip ? { ...clip, takes } : c)) };
		})
	});
	const accepted = change((_, clip) => {
		const section = p.sections.find((s) => s.id === clip.sectionId);
		return section ? hashSection(p, section) : null;
	});
	// its track has another style by now, which the section's hash knows nothing of
	return staleClips(accepted).some((c) => c.clipId === clipId) ? change(() => null) : accepted;
}
