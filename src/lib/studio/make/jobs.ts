// What a recipe hands over: a job for the engine with all it takes to put the answer in its place,
// and the answer. Between the two is run.ts. The project may change while a job runs, so a job
// holds copies of what it was made for, and nothing of the project is touched until takes.ts puts
// the answer into it as it is by then.

import type { Emphasis, MusicJob } from '../../yue2/edit-types';
import type { Selection } from '../../yue2/pipeline';
import type { Cot } from '../../yue2/prompt';
import { randomSeed } from '../../yue2/rng';
import type { FitScore } from '../analysis/fit';
import {
	beatsPerBar,
	hashSection,
	newId,
	type Asset,
	type Fit,
	type Note,
	type Project,
	type Section,
	type Song,
	type StemKind,
	type Strength
} from '../model';
import { GROUP_BARS, writeScore, type Score, type ScoreSection } from '../theory/score';
import { cutChords, fitChords } from '../theory/spans';
import {
	beatsOf,
	buildRequest,
	chordRow,
	lengthFor,
	lyricsText,
	strengthSpans,
	styleLine,
	USUAL_LATE,
	type BaseRequest,
	type Form
} from './request';
import type { Replaced, StemLevel } from './levels';
import { cutFrame } from './songs';

/** Sections that follow one another: indices in Project.sections, both included. */
export interface Run {
	first: number;
	last: number;
}

export const wholeSong = (p: Pick<Project, 'sections'>): Run => ({
	first: 0,
	last: p.sections.length - 1
});

/** The run from one section to another; null: one of them is gone, or they are the wrong way round. */
export function runOf(
	p: Pick<Project, 'sections'>,
	firstId: string,
	lastId: string = firstId
): Run | null {
	const [first, last] = [firstId, lastId].map((id) => p.sections.findIndex((s) => s.id === id));
	return first >= 0 && last >= first ? { first, last } : null;
}

/** How many takes, on which seeds. */
export interface Seeds {
	takes?: number;
	/** One for each take instead of new ones; of the music, and of the sound. */
	seeds?: readonly { lmSeed: number; seed: number }[];
}

export function drawSeeds({ takes = 1, seeds }: Seeds): { lmSeed: number; seed: number }[] {
	if (seeds) return [...seeds];
	return Array.from({ length: takes }, () => ({ lmSeed: randomSeed(), seed: randomSeed() }));
}

/** A song to go on from: what a job for sections in the middle of one needs of it (redo.ts). */
export interface Splice {
	song: Song;
	/** Frames of it that stay in front of the new music. */
	keep: number;
	/** Its frame that comes after the new music; null: nothing does. */
	resume: number | null;
	/** Seconds from there to the next beat, the first one of the section that stays. */
	upbeat: number;
	/** The frame of the new song where the new music should end. */
	end: number;
}

/** One song, or one part of a song, for the engine to make. */
export interface SongJob {
	kind: Song['kind'];
	music: MusicJob;
	/** As the project was when the job was made. */
	form: Form;
	/** The whole new song's; it may begin with a run-up, which no project has. */
	sections: Section[];
	/** Which of them are new music. */
	made: Run;
	/** For each of them hashSection() of then; null where it isn't new. */
	madeFor: (string | null)[];
	/** What is written, from its first beat on: for finding the beats in its sound. */
	score: FitScore;
	/** Going on from a song; null: a song of its own. */
	splice: Splice | null;
	/** One instrument alone: which. null: the band, to be split. */
	stem: StemKind | null;
	/** One instrument alone: what plays in its place now, for each of `sections`; null: nothing. */
	replaces: (Replaced | null)[];
}

/** A sound that plays one instrument of a song. */
export interface StemSound {
	kind: StemKind;
	asset: Asset;
	/** Seconds of the song before it: it may begin in the middle. Its beats are where the song's are. */
	from: number;
	/** One instrument alone: how loud it is beside what it replaces, for each section of the song. */
	levels?: (StemLevel | null)[];
}

/** What a job became. placeMade() in takes.ts puts it into the project. */
export interface Made {
	song: Song;
	/** Every sound that belongs to it, its own first. */
	assets: Asset[];
	/** The tempo `fit`s are against. */
	tempo: number;
	made: Run;
	madeFor: (string | null)[];
	/** Where the beats of the new music are, or of its first section: fitAt() of the song. */
	fit: Fit;
	/** The song it goes on from, as it was for the job: its beats can be put right meanwhile. */
	parent: Song | null;
	/** Frames [from, to) of the song that are new music. */
	from: number;
	to: number;
	/** What the takes will play; empty until the band is split. */
	stems: StemSound[];
}

// ------------------------------------------------------------------------------------ the run-up

/**
 * Bars to play before the first section of a run, over the chord of the bar before it: in the middle
 * of a song the band is playing already, and a take that starts cold has to get going first. The
 * clip begins after them.
 */
export function runUp(p: Pick<Project, 'sections' | 'meter'>, run: Run, bars: number): Section[] {
	const before = p.sections[run.first - 1];
	const bar = beatsPerBar(p.meter);
	const last = before ? cutChords(before.chords, (before.bars - 1) * bar, before.bars * bar) : [];
	const chords = last.some((c) => c.chord) ? last : cutChords(p.sections[run.first].chords, 0, bar);
	const out: Section[] = [];
	for (let left = bars; left > 0; left -= GROUP_BARS) {
		const n = Math.min(left, GROUP_BARS);
		out.push({
			id: newId(),
			kind: out.length ? 'verse' : 'intro',
			bars: n,
			chords: fitChords(chords, n * bar),
			lyrics: '',
			melody: [],
			strength: p.sections[run.first].strength
		});
	}
	return out;
}

/** A section's own copy: what is made for it must not change with it. */
export function copyOf(s: Section): Section {
	return {
		...s,
		chords: s.chords.map((c) => ({ ...c })),
		melody: s.melody.map((n) => ({ ...n })),
		strength: s.strength && { ...s.strength }
	};
}

/** The project's hash of each section of a run. */
export const hashesOf = (p: Project, run: Run): string[] =>
	p.sections.slice(run.first, run.last + 1).map((s) => hashSection(p, s));

// ------------------------------------------------------------------------------------ a new song

/** The notes of a score in one row, in beats from its start. */
export function writtenNotes(score: Pick<Score, 'sections' | 'meter'>): Note[] {
	const bar = beatsPerBar(score.meter);
	let start = 0;
	return score.sections.flatMap((s) => {
		const at = start;
		start += s.bars * bar;
		return [...s.vocal, ...s.ins]
			.sort((a, b) => a.start - b.start)
			.map((n) => ({ ...n, start: at + n.start }));
	});
}

export interface NewSong {
	kind: Song['kind'];
	stem: StemKind | null;
	/** The words for the model: the project's, or the instrument's. */
	style: string;
	/** Whether anything is sung. */
	sung: boolean;
	/**
	 * The voices of each section, by its index in the run; below 0 it is the run-up's. `seed` is the
	 * take's: another take may be given another tune.
	 */
	voices: (seed: number) => (s: Section, i: number) => Pick<ScoreSection, 'vocal' | 'ins'>;
	/** Whether the score names the chords (`cot: 'full'`). */
	chords: boolean;
	/** How hard a section's style and words pull. */
	strength: (s: Section) => Strength;
	/** The tags of `style` that shall be heard more. */
	emphasis?: Emphasis[];
	selection: Selection;
	/** Bars of run-up. */
	leadBars: number;
	/** What plays there now, for each section of the run (levels.ts). */
	replaces?: readonly (Replaced | null)[];
	base?: BaseRequest;
}

/** Jobs for a run of sections as a song by itself, one for each pair of seeds; none for no section. */
export function newSongJobs(p: Project, run: Run, how: NewSong, seeds: Seeds): SongJob[] {
	const own = p.sections.slice(run.first, run.last + 1).map(copyOf);
	if (!own.length) return [];
	const form: Form = {
		tempo: p.tempo,
		meter: { ...p.meter },
		key: p.key,
		style: p.style,
		strength: { ...p.strength }
	};
	const up = runUp(p, run, how.leadBars);
	const lead = up.length;
	const sections = [...up, ...own];
	const scoreFor = (seed: number): Score => {
		const voices = how.voices(seed);
		return {
			tempo: p.tempo,
			meter: p.meter,
			key: p.key,
			sections: sections.map((s, i) => ({
				kind: s.kind,
				bars: s.bars,
				chords: how.chords ? s.chords : [],
				...voices(s, i - lead)
			}))
		};
	};
	const named = how.chords && sections.some((s) => s.chords.some((c) => c.chord));
	const cot: Cot = named ? 'full' : 'melody';
	const usual: Fit = { offset: USUAL_LATE, rate: 1, confidence: 0 };
	const frames = sections.map((_, i) =>
		cutFrame(usual, beatsOf(sections.slice(0, i), p.meter), p.tempo)
	);
	return drawSeeds(seeds).map(({ lmSeed, seed }) => {
		const score = scoreFor(lmSeed);
		return {
			kind: how.kind,
			music: {
				selection: { ...how.selection },
				...(how.emphasis && { emphasis: how.emphasis }),
				...buildRequest({
					style: styleLine(how.style, p.tempo, !how.sung),
					lyrics: lyricsText(how.sung ? sections : sections.map((s) => ({ ...s, lyrics: '' }))),
					abc: writeScore(score, { chords: named }),
					cot,
					length: lengthFor(beatsOf(sections, p.meter), p.tempo),
					lmSeed,
					seed,
					spans: strengthSpans(sections.map(how.strength), frames),
					base: how.base
				})
			},
			form,
			sections,
			made: { first: lead, last: sections.length - 1 },
			madeFor: [...up.map(() => null), ...hashesOf(p, run)],
			score: {
				tempo: p.tempo,
				meter: form.meter,
				// what the score doesn't name can't tell where the bars are
				chords: named ? chordRow(sections, p.meter) : [],
				notes: writtenNotes(score)
			},
			splice: null,
			stem: how.stem,
			replaces: [...up.map(() => null), ...(how.replaces ?? own.map(() => null))]
		};
	});
}
