// Where a stem made alone can have its notes from, besides its chords: what somebody has sung,
// played or brought in on another track.

import { activeTake } from '../../make/takes';
import type { Run } from '../../make/jobs';
import { sectionStarts, type Project, type Take, type Track } from '../../model';
import type { StemNotes } from '../../state/orders';
import { lineFor, type Density } from '../../theory/lines';
import { SAME } from '../../theory/spans';
import { placedClips } from './placed';
import type { NotesFrom } from './stems-view.svelte';

export interface NoteSource {
	trackId: string;
	/** null: the notes of several recordings are not found yet, `unheard`: one at a time. */
	notes: StemNotes | null;
	/** Takes nobody has looked for notes in. One alone is listened to when its turn comes. */
	unheard: string[];
}

const heardOver = (p: Project, track: Track, run: Run): Take[] => {
	const starts = sectionStarts(p);
	return placedClips(p.sections, p.meter, track)
		.filter((c) => c.from < starts[run.last + 1] - SAME && c.to > starts[run.first] + SAME)
		.map((c) => activeTake(c.clip))
		.filter((t) => t !== null);
};

const isOwn = ({ origin: { type } }: Take) =>
	type === 'recording' || type === 'midi' || type === 'import';

/** Other tracks with a recording, a file or MIDI over a run. */
export function noteSources(p: Project, run: Run, trackId: string | null): NoteSource[] {
	return p.tracks.flatMap((track): NoteSource[] => {
		if (track.id === trackId) return [];
		const takes = heardOver(p, track, run);
		if (!takes.some(isOwn)) return [];
		const unheard = takes.filter((t) => !t.notes.length).map((t) => t.id);
		const notes: StemNotes | null = !unheard.length
			? { from: 'track', trackId: track.id }
			: takes.length === 1
				? { from: 'take', takeId: takes[0].id }
				: null;
		return [{ trackId: track.id, notes, unheard }];
	});
}

/**
 * Where a stem's notes come from unless the person says otherwise: what they put there themselves,
 * else its chords.
 */
export function usualNotes(p: Project, track: Track, run: Run): 'own' | 'chords' {
	const takes = heardOver(p, track, run);
	return takes.length === 1 && isOwn(takes[0]) ? 'own' : 'chords';
}

/** What the person chose for a stem, as an order has it; null: it can't be had here and now. */
export function notesFor(p: Project, track: Track, run: Run, from: NotesFrom): StemNotes | null {
	// a score can't hold drums: they are made from their style and their length
	if (from === 'chords' || track.kind === 'drums') return { from: 'chords' };
	if (from === 'own') {
		const own = heardOver(p, track, run);
		return own.length === 1 ? { from: 'take', takeId: own[0].id } : null;
	}
	return noteSources(p, run, track.id).find((s) => s.trackId === from.trackId)?.notes ?? null;
}

/**
 * What a stem made alone in a run is made from: what the person chose, where these sections have it,
 * and the notes for its order. `notes` null: the track chosen has recordings nobody has looked for
 * notes in. Nothing can be made from it yet, and never from the chords instead.
 */
export function chosenNotes(
	p: Project,
	track: Track,
	run: Run,
	{ from: wanted, density }: { from?: NotesFrom; density?: Density }
): { from: NotesFrom; notes: StemNotes | null } {
	const from = wanted ?? usualNotes(p, track, run);
	const line = lineFor(track.kind);
	const chords = {
		from: 'chords',
		...(line && line !== 'drums' && density && { density })
	} as const;
	const there =
		typeof from === 'object'
			? noteSources(p, run, track.id).some((s) => s.trackId === from.trackId)
			: from === 'own' && notesFor(p, track, run, 'own') !== null;
	if (!there || track.kind === 'drums') return { from: 'chords', notes: chords };
	return { from, notes: notesFor(p, track, run, from) };
}
