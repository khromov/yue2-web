// Where the sound that goes out comes from: what a model made, and what the person brought. For the
// note beside an export: who may do what with it, and that parts of it are made by AI.

import { SPLITTERS } from '../../separation/catalog';
import type { Project, Take, Track } from '../../model';
import { MODELS } from '../../../yue2/models';

export interface Origins {
	/** Tracks with something of the model's in them. */
	ai: Track[];
	/** Tracks with a recording, a file or notes in them. */
	own: Track[];
	/** The licence of a model that made some of it allows no commercial use. */
	nonCommercial: boolean;
	/** Some of it was split into stems, by a model that has no clear licence. */
	split: boolean;
}

/** Creative Commons' "NC". */
export const forbidsCommerce = (license: string): boolean => /\bNC\b/.test(license);

/** No splitter there is names a licence for its weights: which one was used is not kept. */
const unclearSplitters = Object.values(SPLITTERS).some((s) => /not clear|none/i.test(s.license));

/** `heard`: ids of the takes that go out. */
export function originsOf(p: Project, heard: ReadonlySet<string>): Origins {
	const out: Origins = { ai: [], own: [], nonCommercial: false, split: false };
	for (const track of p.tracks) {
		const takes = track.clips.flatMap((c) =>
			c.takes.filter((t) => t.id === c.active && heard.has(t.id))
		);
		const songs = takes.map(songIdOf).filter((id) => id !== null);
		if (songs.length) out.ai.push(track);
		if (songs.length < takes.length) out.own.push(track);
		out.split ||= unclearSplitters && takes.some((t) => wasSplit(p, t));
		out.nonCommercial ||= songs.some((id) => {
			const model = p.songs.find((s) => s.id === id)?.selection.model;
			// a song that is gone says nothing any more: better too careful
			return model === undefined || forbidsCommerce(MODELS[model]?.license ?? '');
		});
	}
	return out;
}

/** Whether the splitter made its sound. An older take that doesn't say has another than its song. */
function wasSplit(p: Project, { origin, assetId }: Take): boolean {
	if (origin.type !== 'solo') return origin.type === 'split';
	const song = p.songs.find((s) => s.id === origin.songId);
	return origin.cleaned === true || (song !== undefined && song.assetId !== assetId);
}

const songIdOf = ({ origin }: Take): string | null =>
	origin.type === 'split' || origin.type === 'solo' ? origin.songId : null;
