// The whole band: a song from all sections, or from a few of them by themselves.

import { hashSection, type Project, type Song } from '../model';
import type { Selection } from '../../yue2/pipeline';
import { bandScore } from '../theory/score';
import { newSongJobs, wholeSong, type Made, type Run, type Seeds, type SongJob } from './jobs';
import { forScore, hasWords, type BaseRequest } from './request';
import { cutFrame, fitAt, sameMusic, songStarts } from './songs';
import { staleAgainst } from './stale';
import { emphasisFor } from './strong-tags';
import { tunesFor, withTune, type TuneChoice } from './tunes';

export interface BandOptions extends Seeds {
	/** Absent: every section. Else a short song of these alone: what redo.ts falls back on. */
	run?: Run;
	/** A bar to get going before a run in the middle of the song; it is not heard. On by default. */
	leadIn?: boolean;
	/** What is sung where the person has written no tune: one for each take, when absent. */
	tune?: TuneChoice;
	base?: BaseRequest;
}

/** Jobs for new takes of the band, each on seeds of its own. */
export function bandJobs(
	p: Project,
	selection: Selection,
	{ run = wholeSong(p), leadIn = true, tune = 'new', base, ...seeds }: BandOptions = {}
): SongJob[] {
	const sung = p.sections.slice(run.first, run.last + 1).some(hasWords);
	return newSongJobs(
		p,
		run,
		{
			kind: 'band',
			stem: null,
			style: p.style,
			sung,
			voices: (seed) => {
				const guides = tunesFor(p, tune, seed);
				return (s, i) =>
					bandScore({ ...p, sections: [forScore(withTune(s, guides[run.first + i]))] }).sections[0];
			},
			chords: true,
			strength: (s) => s.strength ?? p.strength,
			emphasis: emphasisFor(p),
			selection,
			leadBars: leadIn && run.first > 0 ? 1 : 0,
			base
		},
		seeds
	);
}

/**
 * A song of the band the project has already, as if it had just been made: to split it now, or again
 * with another model. Of a version with some sections made again only those are new. Its takes
 * are up to date where its sections still are as it was made for.
 */
export function madeBefore(p: Project, song: Song): Made | null {
	const asset = p.assets.find((a) => a.id === song.assetId);
	if (!asset || !song.sections.length) return null;
	const parent = p.songs.find((s) => s.id === song.parentId);
	// by the music: where a section was moved, the song keeps its old music under another id
	const isNew = song.sections.map(
		(_, index) =>
			!parent?.sections.some((_, old) =>
				sameMusic({ song, index }, { song: parent, index: old }, p)
			)
	);
	const all = { first: 0, last: song.sections.length - 1 };
	const made = isNew.includes(true)
		? { first: isNew.indexOf(true), last: isNew.lastIndexOf(true) }
		: all;
	const starts = songStarts(song, p.meter);
	const cutAt = (beat: number) => cutFrame(fitAt(song, beat), beat, p.tempo);
	return {
		song,
		assets: [asset],
		tempo: p.tempo,
		made,
		madeFor: song.sections.map((was, index) => {
			const now = p.sections.find((s) => s.id === was.id);
			if (!now || index < made.first || index > made.last) return null;
			const place = { index, within: 0, ends: [starts[index + 1] - starts[index]] };
			// no hash reads like this: what it was made for can't be hashed again without the project of then
			return staleAgainst(p, song, place, now, p.style).length
				? 'changed-since'
				: hashSection(p, now);
		}),
		fit: fitAt(song, starts[made.first]),
		parent: null,
		from: made.first ? cutAt(starts[made.first]) : 0,
		to: made.last < all.last ? cutAt(starts[made.last + 1]) : song.tokens.length,
		stems: []
	};
}
