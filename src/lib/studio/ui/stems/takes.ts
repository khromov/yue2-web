// Which songs of the whole band a section can choose among, which takes a stem has in several
// sections at once, and the way from take to take.

import { activeTake, soloTakes, useSong } from '../../make/takes';
import { songOf } from '../../make/songs';
import type { Clip, Project, Song, Take, Track } from '../../model';
import type { Run } from '../../make/jobs';
import type { Audition } from '../../state/transport.svelte';

/** The songs of the band that have music for sections, the oldest first, and which of them plays. */
export interface BandTakes {
	songs: Song[];
	/** Of a song with music for some of these sections only: their ids, by the song's. */
	parts: ReadonlyMap<string, readonly string[]>;
	/** null: nothing of the band plays, or some stems are from one song and some from another. */
	playing: string | null;
	mixed: boolean;
}

export function bandTakes(p: Project, run: Run): BandTakes {
	const ids = new Set(p.sections.slice(run.first, run.last + 1).map((s) => s.id));
	const clips = p.tracks
		.flatMap((t) => t.clips)
		.filter((c) => c.sectionId !== null && ids.has(c.sectionId));
	const fromBand = (t: Take | null) => (t?.origin.type === 'split' ? songOf(p.songs, t) : null);
	const all = new Set(clips.flatMap((c) => c.takes.map(fromBand)));
	const heard = new Set(clips.map((c) => fromBand(activeTake(c))).filter((s) => s !== null));
	const songs = p.songs.filter((s) => all.has(s));
	const parts = new Map<string, readonly string[]>();
	for (const s of songs) {
		const has = new Set(
			clips.filter((c) => c.takes.some((t) => fromBand(t) === s)).map((c) => c.sectionId!)
		);
		if (has.size < ids.size) parts.set(s.id, [...has]);
	}
	return {
		songs,
		parts,
		playing: heard.size === 1 ? [...heard][0].id : null,
		mixed: heard.size > 1
	};
}

/** A take for a clip. */
export interface TakePick {
	clipId: string;
	takeId: string;
}

/** What one song has for a stem in several sections: chosen or heard as one. */
export interface StemTake {
	songId: string;
	/** Made alone, or from the whole band. */
	alone: boolean;
	createdAt: number;
	picks: TakePick[];
	/** It is what plays wherever it has something. */
	plays: boolean;
}

export interface StemTakes {
	list: StemTake[];
	/** Clips of the stem there. */
	clips: number;
	/** Not all of them play the same one of the list. */
	mixed: boolean;
}

/**
 * The takes of a stem over several sections, the oldest first: those that go over more than one of
 * them. What there is for a single section is chosen on its own clip.
 */
export function stemTakes(
	p: Project,
	track: Pick<Track, 'clips'>,
	ids: readonly string[]
): StemTakes {
	const clips = track.clips.filter((c) => c.sectionId !== null && ids.includes(c.sectionId));
	const list = p.songs.flatMap((song): StemTake[] => {
		const own = clips.flatMap((clip) => {
			// the newest, if it was split more than once
			const take = clip.takes.findLast((t) => songOf(p.songs, t)?.id === song.id);
			return take ? [{ clip, take }] : [];
		});
		if (!own.length || own.length < Math.min(2, clips.length)) return [];
		return [
			{
				songId: song.id,
				alone: own[0].take.origin.type === 'solo',
				createdAt: song.createdAt,
				picks: own.map(({ clip, take }) => ({ clipId: clip.id, takeId: take.id })),
				plays: own.every(({ clip, take }) => clip.active === take.id)
			}
		];
	});
	const mixed = clips.length > 0 && !list.some((x) => x.plays && x.picks.length === clips.length);
	return { list, clips: clips.length, mixed };
}

/** The takes of a list a clip's own take belongs to: what "in every section" would choose. */
export const takeEverywhere = (takes: StemTakes, takeId: string): StemTake | null =>
	takes.list.find((x) => x.picks.length > 1 && x.picks.some((k) => k.takeId === takeId)) ?? null;

/** What clips play while something is only listened to, where that is not what they have chosen. */
export function heardInstead(p: Project, a: Audition | null): TakePick[] {
	if (!a) return [];
	const clips = p.tracks.flatMap((t) => t.clips);
	const pick = (clip: Clip, takeId: string | null): TakePick[] =>
		takeId === null || takeId === clip.active ? [] : [{ clipId: clip.id, takeId }];
	if (a.type === 'take') {
		const clip = clips.find((c) => c.takes.some((t) => t.id === a.takeId));
		return clip ? pick(clip, a.takeId) : [];
	}
	const alone = soloTakes(p, a.songId, a.sectionIds);
	if (alone.length) return alone.flatMap(({ clip, take }) => pick(clip, take.id));
	const next = useSong(p, a.songId, a.sectionIds).tracks.flatMap((t) => t.clips);
	return clips.flatMap((clip, i) => pick(clip, next[i].active));
}

/** The id of the take that comes `by` places after one, round and round; from silence the first or last. */
export function takeBeside(takes: readonly Pick<Take, 'id'>[], id: string | null, by: 1 | -1) {
	if (!takes.length) return null;
	const at = takes.findIndex((t) => t.id === id);
	const from = at < 0 && by < 0 ? 0 : at;
	return takes[(from + by + takes.length) % takes.length].id;
}
