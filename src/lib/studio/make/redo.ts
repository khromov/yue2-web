// A section or a few of them again, in the song they are in: the music before them stays and is
// gone on from, what comes after them stays too. Asked of a song is only that it has the two
// neighbours in this order: what it has between them is replaced, whether that is the same
// sections, others, or none. So a section that was added, moved, or is longer now can be made in
// place as well.
//
// The model hears what comes before and never what comes after (docs/STUDIO.md).

import { FRAME_RATE } from '../../yue2/constants';
import type { Selection } from '../../yue2/pipeline';
import {
	beatsPerBar,
	newId,
	secondsPerBeat,
	type Clip,
	type Fit,
	type Meter,
	type Project,
	type Section,
	type Song
} from '../model';
import { keyOf } from '../theory/keys';
import { bandScore, writeScore } from '../theory/score';
import { cutChords } from '../theory/spans';
import {
	copyOf,
	drawSeeds,
	hashesOf,
	writtenNotes,
	type Run,
	type Seeds,
	type SongJob,
	type Splice
} from './jobs';
import {
	beatsOf,
	buildRequest,
	chordRow,
	forScore,
	hasWords,
	lengthFor,
	lyricsText,
	strengthSpans,
	styleLine,
	type BaseRequest
} from './request';
import { shortened } from './sections';
import {
	beatInto,
	beatSeconds,
	cutFrame,
	fitAt,
	placeInSong,
	sameMusic,
	songHead,
	songOf,
	songStarts
} from './songs';
import { emphasisFor } from './strong-tags';
import { activeTake } from './takes';
import { songTunes, tunesFor, withTune, type TuneChoice } from './tunes';

/**
 * Why a run can't be made again in place. The next best is always a short song of it alone:
 * bandJobs(project, selection, { run }).
 *
 *   no-song      nothing was made for this project yet
 *   whole        it is the whole song: make the band again
 *   tempo, meter, key   the song is in another one than the project now
 *   not-in-song  the section beside it is new to the song (added, or a copy): `sectionId`
 *   moved        the sections beside it stand in another order in the song
 *   longer       the section before it has more bars now than it has in the song
 *   too-short    the song ends before it gets there
 */
export type RedoProblem =
	| { code: 'no-song' | 'whole' | 'tempo' | 'meter' | 'key' | 'too-short' }
	| { code: 'not-in-song' | 'moved' | 'longer'; sectionId: string };

export interface RedoPlan {
	run: Run;
	splice: Splice;
	/** The new song's sections, and which of them are the run. */
	sections: Section[];
	made: Run;
}

export type RedoAnswer = { plan: RedoPlan } | { problems: RedoProblem[] };

/** Whether a run can be made again in one song, and how. */
export function planRedoIn(p: Project, run: Run, song: Song): RedoAnswer {
	const problems: RedoProblem[] = [];
	const before = p.sections[run.first - 1];
	const after = p.sections[run.last + 1];
	if (!before && !after) return { problems: [{ code: 'whole' }] };
	const head = songHead(song);
	if (head) {
		if (head.tempo !== Math.round(p.tempo)) problems.push({ code: 'tempo' });
		if (beatsPerBar(head.meter) !== beatsPerBar(p.meter)) problems.push({ code: 'meter' });
		// C and Am are one row of notes: what is there goes with what comes
		if (keyOf(head.key).signature !== keyOf(p.key).signature) problems.push({ code: 'key' });
	}
	const find = (s: Section) => song.sections.findIndex((old) => old.id === s.id);
	const i = before ? find(before) : -1;
	const j = after ? find(after) : song.sections.length;
	if (before && i < 0) problems.push({ code: 'not-in-song', sectionId: before.id });
	if (after && j < 0) problems.push({ code: 'not-in-song', sectionId: after.id });
	if (before && after && i >= 0 && j >= 0 && j <= i)
		problems.push({ code: 'moved', sectionId: before.id });
	if (before && i >= 0 && before.bars > song.sections[i].bars)
		problems.push({ code: 'longer', sectionId: before.id });
	if (problems.length) return { problems };

	const { tokens } = song;
	const starts = songStarts(song, p.meter);
	const sections = p.sections.slice(run.first, run.last + 1).map(copyOf);
	const beats = beatsOf(sections, p.meter);
	// one that was made shorter since ends where it ends now
	const start = before ? starts[i] + before.bars * beatsPerBar(p.meter) : 0;
	// A start that was put right by hand has its music end where what followed it came, and its last beat
	// before that or after it: what is new begins with whichever comes first
	const ends = [fitAt(song, start), beatInto(song, start).fit];
	const keep = before ? Math.min(...ends.map((fit) => cutFrame(fit, start, p.tempo))) : 0;
	const resume = after ? cutFrame(fitAt(song, starts[j]), starts[j], p.tempo) : null;
	if (keep >= tokens.length || (resume !== null && resume >= tokens.length))
		return { problems: [{ code: 'too-short' }] };
	const upbeat = after
		? beatSeconds(fitAt(song, starts[j]), starts[j], p.tempo) - resume! / FRAME_RATE
		: 0;
	// by the beat it goes on in; what follows may keep another one
	const over = beatSeconds(beatInto(song, start).fit, start + beats, p.tempo);
	const kept = before
		? [...song.sections.slice(0, i), shortened(song.sections[i], before.bars, p.meter)]
		: [];
	// Where a section was moved, its old music may stay in the song. An id names one place in it, and
	// from now on this section's is the new one
	const again = new Set(sections.map((s) => s.id));
	const stays = (s: Section): Section =>
		again.has(s.id) ? { ...copyOf(s), id: newId() } : copyOf(s);
	return {
		plan: {
			run,
			splice: {
				song,
				keep,
				resume,
				upbeat,
				// to the nearest frame, which is `resume` where it has as many bars as what it replaces
				end: after ? Math.round((over - upbeat) * FRAME_RATE) : Math.ceil(over * FRAME_RATE)
			},
			sections: [...kept.map(stays), ...sections, ...song.sections.slice(j).map(stays)],
			made: { first: kept.length, last: kept.length + sections.length - 1 }
		}
	};
}

/**
 * Where the beats are taken to be that a plan's cut goes by: those it goes on in, which a start made
 * again has of its own; for a new start those of what comes after it. As sure as its `confidence`.
 */
export function cutBy({ splice: { song }, sections, made }: RedoPlan, meter: Meter): Fit {
	if (made.first) return beatInto(song, beatsOf(sections.slice(0, made.first), meter)).fit;
	const rest = beatsOf(sections.slice(made.last + 1), meter);
	return fitAt(song, songStarts(song, meter).at(-1)! - rest);
}

/**
 * The plan in the song that sounds most like what is heard around the run now: after several
 * redone versions the last one need not be the one the person kept. Where no song will do, the
 * problems of the one that has the fewest.
 */
export function planRedo(p: Project, run: Run): RedoAnswer {
	const songs = p.songs.filter((s) => s.kind === 'band');
	if (run.first === 0 && run.last === p.sections.length - 1)
		return { problems: [{ code: 'whole' }] };
	let best: { plan: RedoPlan; score: number } | null = null;
	let least: RedoProblem[] | null = null;
	const heard = heardAround(p, run);
	// the newest first: it wins where they are alike
	for (const song of songs.toReversed()) {
		const answer = planRedoIn(p, run, song);
		if ('problems' in answer) {
			if (!least || answer.problems.length < least.length) least = answer.problems;
			continue;
		}
		const score = heard.reduce((sum, h) => sum + (hasMusic(p, song, h) ? h.weight : 0), 0);
		if (!best || score > best.score + 1e-9) best = { plan: answer.plan, score };
	}
	return best ? { plan: best.plan } : { problems: least ?? [{ code: 'no-song' }] };
}

/** A stretch of a song's music that is heard in the project now. */
interface Heard {
	song: Song;
	/** Index of the song's section, and the id of the project's. */
	index: number;
	sectionId: string;
	weight: number;
}

/** What plays outside the run. The section before it counts most: the new music goes on from it. */
function heardAround(p: Project, run: Run): Heard[] {
	const weights = new Map(
		p.sections.flatMap((s, i) => {
			if (i >= run.first && i <= run.last) return [];
			return [[s.id, i === run.first - 1 ? 16 : i === run.last + 1 ? 4 : 1] as const];
		})
	);
	const all = p.tracks
		.flatMap((t) => t.clips)
		.flatMap((clip: Clip): Heard[] => {
			const take = activeTake(clip);
			const weight = clip.sectionId === null ? undefined : weights.get(clip.sectionId);
			if (!take || !weight || take.origin.type !== 'split') return [];
			const song = songOf(p.songs, take);
			const place = song && placeInSong(song, clip, take, p);
			return place ? [{ song, index: place.index, sectionId: clip.sectionId!, weight }] : [];
		});
	// each section counts once, however many stems it has
	const stems = new Map<string, number>();
	for (const h of all) stems.set(h.sectionId, (stems.get(h.sectionId) ?? 0) + 1);
	return all.map((h) => ({ ...h, weight: h.weight / stems.get(h.sectionId)! }));
}

/** Whether a song has the very music that is heard, taken over from the song it was made from. */
function hasMusic(p: Project, song: Song, heard: Heard): boolean {
	const index = song.sections.findIndex((s) => s.id === heard.sectionId);
	return index >= 0 && sameMusic({ song, index }, heard, p);
}

// ------------------------------------------------------------------------------------ jobs

/** Tokens written past the end of what is made anew: 3 s, so that the end is no end. */
const BEYOND = 3 * FRAME_RATE;
/** At the song's start 8 s: its beats are looked for in them too, and in 2 bars there are too few. */
const BEYOND_START = 8 * FRAME_RATE;

export interface RedoOptions extends Seeds {
	/** Absent: as the song was made. */
	selection?: Selection;
	/**
	 * What is sung where the person has written no tune: one for each take, when absent. 'same' keeps
	 * the tune that is heard there: other choruses of the song are sung to it too.
	 */
	tune?: TuneChoice;
	base?: BaseRequest;
}

/** Jobs for new takes of a run in its song. Each is a version of the song with only the run new. */
export function redoJobs(
	p: Project,
	{ run, splice, sections, made }: RedoPlan,
	{ selection, tune = 'new', base, ...seeds }: RedoOptions = {}
): SongJob[] {
	const { song, keep, resume, end } = splice;
	const form = {
		tempo: p.tempo,
		meter: { ...p.meter },
		key: p.key,
		style: p.style,
		strength: { ...p.strength }
	};
	// what stays is asked for as the song was, with the tune it is sung to
	const old = songTunes(song, p.meter);
	const kept = sections.map((s, i) =>
		withTune(s, i < made.first ? old[i] : old[old.length - (sections.length - i)])
	);
	const scoreFor = (seed: number) => {
		const guides = tunesFor(p, tune, seed);
		return bandScore({
			...form,
			sections: sections.map((s, i) =>
				forScore(
					i < made.first || i > made.last
						? kept[i]
						: withTune(s, guides[run.first + i - made.first])
				)
			)
		});
	};
	const chords = sections.some((s) => s.chords.some((c) => c.chord));
	const emphasis = emphasisFor(p);
	const own = sections.slice(made.first, made.last + 1);
	const heard = sections.slice(made.first);
	// where each section starts in the new song; only those with new tokens matter
	const frames = sections.map((_, i) => {
		if (i === made.first) return keep;
		const beat = beatsOf(sections.slice(0, i), p.meter);
		const first = beatsOf(sections.slice(0, made.first), p.meter);
		return cutFrame(i > made.first ? beatInto(song, first).fit : fitAt(song, beat), beat, p.tempo);
	});
	const ring = lengthFor(beatsOf(own, p.meter), p.tempo);
	const beyond = keep > 0 ? BEYOND : BEYOND_START;
	// what is written: the run, and into what follows it
	const written = (end - keep + beyond) / FRAME_RATE / secondsPerBeat(p.tempo);
	const length =
		resume === null
			? { floor: end, budget: end + ring.budget - ring.floor }
			: // the song goes on: it may not end here
				{ floor: end + beyond, budget: end + beyond };
	return drawSeeds(seeds).map(({ lmSeed, seed }) => {
		const score = scoreFor(lmSeed);
		const { request, guidance } = buildRequest({
			style: styleLine(p.style, p.tempo, !sections.some(hasWords)),
			lyrics: lyricsText(sections),
			abc: writeScore(score, { chords }),
			cot: chords ? 'full' : 'melody',
			length,
			lmSeed,
			// the sound's own seed stays: the band sounds more like itself
			seed: song.request.seed >= 0 ? song.request.seed : seed,
			spans: strengthSpans(
				sections.map((s) => s.strength ?? p.strength),
				frames
			),
			base
		});
		return {
			kind: 'band',
			music: {
				selection: { ...(selection ?? song.selection) },
				request,
				...(guidance && { guidance }),
				...(emphasis && { emphasis }),
				...(keep > 0 && { keep: song.tokens.slice(0, keep) })
			},
			form,
			sections,
			made,
			madeFor: sections.map((_, i) =>
				i >= made.first && i <= made.last ? hashesOf(p, run)[i - made.first] : null
			),
			score: {
				tempo: p.tempo,
				meter: form.meter,
				chords: chords ? cutChords(chordRow(heard, p.meter), 0, written) : [],
				notes: writtenNotes({ ...score, sections: score.sections.slice(made.first) }).filter(
					(n) => n.start < written
				)
			},
			splice,
			stem: null,
			replaces: []
		};
	});
}
