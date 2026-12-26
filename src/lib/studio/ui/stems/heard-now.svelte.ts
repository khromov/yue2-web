// What is only listened to, in place of what the song has: which take it is, on which clips it shows,
// and the ways from there. The song is not changed by listening, and that has to be said, or the take
// is thought to be in it.

import type { Track } from '../../model';
import type { Audition } from '../../state/transport.svelte';
import { studio } from '../../state/studio.svelte';
import { usePicks } from './actions';
import { bandTakes, heardInstead, stemTakes, takeBeside, type TakePick } from './takes';

export interface HeardNow {
	/** null: the whole band. */
	track: Track | null;
	/** Which one, of how many. */
	n: number;
	count: number;
	/** Ids of the sections it is heard in. */
	sectionIds: readonly string[];
	/** It is what the song has there. */
	inSong: boolean;
	/** What to hear after it; null: there is no other. */
	next: Audition | null;
	use: () => unknown;
}

const everywhere = () => studio.project.sections.map((s) => s.id);

/** How a take of a stem is heard in the song: one of the band with the other stems as they are. */
export function listenTo(
	{ songId, alone, picks }: { songId: string; alone: boolean; picks: readonly TakePick[] },
	sectionIds: readonly string[]
): Audition {
	return alone
		? { type: 'song', songId, sectionIds }
		: { type: 'take', takeId: picks[0].takeId, alone: false };
}

function nowHeard(a: Audition | null): HeardNow | null {
	const p = studio.project;
	if (!a) return null;
	const picks = heardInstead(p, a);
	const inSong = !picks.length;
	const sectionIds = (a.type === 'song' && a.sectionIds) || everywhere();
	const isIt = (t: { id: string; origin: { type: string; songId?: string } }) =>
		a.type === 'take'
			? t.id === a.takeId
			: t.origin.type === 'solo' && t.origin.songId === a.songId;
	const on = p.tracks.flatMap((track) =>
		track.clips.flatMap((clip) => {
			if (a.type === 'song' && !(clip.sectionId && sectionIds.includes(clip.sectionId))) return [];
			const take = clip.takes.findLast(isIt);
			return take ? [{ track, clip, take }] : [];
		})
	);
	if (on.length === 1) {
		const [{ track, clip, take }] = on;
		const after = takeBeside(clip.takes, take.id, 1)!;
		return {
			track,
			n: clip.takes.indexOf(take) + 1,
			count: clip.takes.length,
			sectionIds: clip.sectionId === null ? [] : [clip.sectionId],
			inSong,
			next:
				after === take.id
					? null
					: { type: 'take', takeId: after, alone: a.type === 'take' && a.alone },
			use: () => studio.edits.chooseTake(clip.id, take.id)
		};
	}
	if (a.type === 'take') return null;
	if (on.length) {
		const { track } = on[0];
		const all = stemTakes(p, track, sectionIds).list;
		// one of the band can only be heard section by section
		const list = all.filter((x) => x.alone);
		const at = list.findIndex((x) => x.songId === a.songId);
		const after = list[(at + 1) % list.length];
		return {
			track,
			n: all.findIndex((x) => x.songId === a.songId) + 1,
			count: all.length,
			sectionIds,
			inSong,
			next: list.length > 1 ? listenTo(after, sectionIds) : null,
			use: () => usePicks(on.map(({ clip, take }) => ({ clipId: clip.id, takeId: take.id })))
		};
	}
	const first = p.sections.findIndex((s) => s.id === sectionIds[0]);
	const run = { first, last: first + sectionIds.length - 1 };
	const { songs } = bandTakes(p, run);
	const at = songs.findIndex((s) => s.id === a.songId);
	if (at < 0) return null;
	const after = songs[(at + 1) % songs.length];
	return {
		track: null,
		n: at + 1,
		count: songs.length,
		sectionIds,
		inSong,
		next: songs.length > 1 ? { ...a, songId: after.id } : null,
		use: () => studio.edits.useSong(a.songId, a.sectionIds)
	};
}

class Hearing {
	readonly now: HeardNow | null = $derived.by(() => nowHeard(studio.transport.audition));
	/** By clip: the take that is heard and not chosen. */
	readonly takes: ReadonlyMap<string, string> = $derived.by(
		() =>
			new Map(
				heardInstead(studio.project, studio.transport.audition).map((x) => [x.clipId, x.takeId])
			)
	);
}

export const hearing = new Hearing();
