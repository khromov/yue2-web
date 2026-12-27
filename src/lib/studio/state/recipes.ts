// The jobs themselves: from an order and the project as it is now to songs, stems and notes in it.
// What is made reaches the project as soon as it is there (landing.ts), so a job that is stopped or
// fails later loses nothing of it, and one that is tried again goes on from there.

import { CancelledError } from '../../yue2/cancelled';
import type { Selection } from '../../yue2/pipeline';
import { SAMPLE_RATE } from '../../yue2/constants';
import { randomSeed } from '../../yue2/rng';
import type { StudioAnalysis } from '../analysis/client';
import { bandJobs, madeBefore } from '../make/band';
import { runOf, type Made, type Run, type Seeds, type SongJob } from '../make/jobs';
import { planRedo, redoJobs, type RedoProblem } from '../make/redo';
import type { BaseRequest } from '../make/request';
import { gainFor } from '../make/levels';
import {
	make,
	splitStems,
	unsplit,
	type MakeHandlers,
	type MakeTools,
	type Unstored
} from '../make/run';
import { checkSolo, driftOf, listenTo, scoreOf, soloJobs } from '../make/solo';
import { sectionStates, staleReasons } from '../make/stale';
import {
	activeTake,
	chooseTake,
	ownStyle,
	placeMade,
	sameIds,
	setOutcome,
	type Ids
} from '../make/takes';
import type { Project } from '../model';
import type { Making } from './downloads';
import { findTake, isPlaced, setNotes } from './edits';
import { asStudioError, CodedError } from './errors';
import { onTheGrid, stretchOf } from './hearing';
import type { Arrival } from './landing';
import { linesFor, refusalOf, type Order } from './orders';
import type { ProgressEvent } from './progress';

/** Why a section was made as a short song of its own. other-model: this place can't run the song's. */
export type NotInPlace = RedoProblem | { code: 'other-model' };

/** A file's or a recording's tempo and key, as measured; likeliest first. */
export interface Measured {
	assetId: string;
	tempo: number;
	/** Seconds into the sound. */
	firstBeat: number;
	/** 0..1, as for a fit: from 0.7 believe it, from 0.35 show it, below that ask. */
	confidence: number;
	/** Half and double, where they may be meant. */
	others: number[];
	keys: { key: string; score: number }[];
	keyConfidence: number;
}

export type Found =
	| { type: 'song'; songId: string }
	| { type: 'not-in-place'; problems: NotInPlace[] }
	| { type: 'notes'; takeId: string; count: number }
	| { type: 'measured'; measured: Measured };

/** What a job works with. */
export interface Bench {
	tools: MakeTools;
	analysis: StudioAnalysis;
	selection: Selection;
	/** What this place runs a song's own selection as; null: it can't. */
	suits: (selection: Selection) => Promise<Selection | null>;
	base: BaseRequest;
	/** Seeds for so many takes, where the person keeps one; undefined: they are drawn. */
	seeds: (takes: number) => Seeds['seeds'];
	/** Stems can be split here. Without that a song is one stem, and a stem alone is taken as it is. */
	canSplit: boolean;
	/** Tags can be made stronger there. */
	strongTags: boolean;
	/** Downloads what this browser hasn't got of all that is needed for this. */
	bring: (making: Making) => Promise<void>;
	/** The project as it is now, also when it isn't open any more. */
	project: () => Project;
	/** Into the project as the job's one step to undo; with `keep` all that is undone is its use. */
	land: (
		change: (p: Project) => Project,
		how?: Pick<Arrival<Project>, 'keep' | 'again'>
	) => Promise<void>;
	/** Into it unseen: the record of a song nobody hears yet. */
	landQuietly: (change: (p: Project) => Project) => Promise<void>;
	tell: (e: ProgressEvent) => void;
	found: (f: Found) => void;
	signal: AbortSignal;
}

/** What is made so far, for trying again. */
export interface Work {
	jobs: SongJob[] | null;
	/** By take. */
	made: Made[];
	/** The next one, when there was no room to store it: a second try only stores it. */
	unstored: Unstored | null;
	/** How many of them are in the project, and how many are split, or listened through, as well. */
	landed: number;
	through: number;
	/** Whether the new takes are heard at once. */
	use: boolean;
	/** For the clips and takes of it: the same in every state of the project's history. */
	ids: Ids;
}

export const newWork = (): Work => ({
	jobs: null,
	made: [],
	unstored: null,
	landed: 0,
	through: 0,
	use: false,
	ids: sameIds()
});

/**
 * For trying again: with nothing made yet it begins anew, from the project as it is by then. Else
 * the takes still missing are made as the others were, on other seeds, as a failure may be the old
 * ones' own.
 */
export function newTry(work: Work): Work {
	const { made, unstored } = work;
	if (!(made.length || unstored) || !work.jobs) return newWork();
	const done = madeOf(work);
	return {
		...work,
		jobs: work.jobs.map((job, i) => (i < done ? job : changed(job, { lmSeed: randomSeed() })))
	};
}

/** How many of its songs are made, one that isn't stored too. */
const madeOf = ({ made, unstored }: Work): number => made.length + (unstored ? 1 : 0);

const changed = (job: SongJob, request: Partial<SongJob['music']['request']>): SongJob => ({
	...job,
	music: { ...job.music, request: { ...job.music.request, ...request } }
});

/** What is still to be made, for the settings and the place as they are now. */
async function upToDate(work: Work, bench: Bench): Promise<void> {
	const jobs = work.jobs ?? [];
	for (let i = madeOf(work); i < jobs.length; i++) {
		const job = changed(jobs[i], bench.base);
		const selection = await bench.suits(job.music.selection);
		jobs[i] = selection ? { ...job, music: { ...job.music, selection } } : job;
	}
}

export async function carryOut(order: Order, bench: Bench, work: Work): Promise<void> {
	await upToDate(work, bench);
	// the project may have changed while it waited
	const why = work.jobs ? null : refusalOf(bench.project(), order);
	if (why === 'no-sound') throw new CodedError('sound-missing');
	if (why) throw new Refused(why);
	switch (order.kind) {
		case 'song':
		case 'sections':
			return makeBand(order, bench, work);
		case 'stem':
			return makeStem(order, bench, work);
		case 'split':
			return splitAgain(order, bench);
		case 'notes':
			return hearNotes(order.takeId, bench);
		case 'measure':
			return measure(order.takeId, bench);
	}
}

/** An order that can't be carried out any more, by the time its turn has come. */
export class Refused extends Error {
	constructor(readonly refusal: NonNullable<ReturnType<typeof refusalOf>>) {
		super(refusal);
		this.name = 'Refused';
	}
}

const handlers = ({ tell }: Bench): MakeHandlers => ({
	onStep: (step) => tell({ type: 'step', step }),
	onEvent: (event) => tell({ type: 'engine', event }),
	onQueue: (ahead) => tell({ type: 'queue', ahead }),
	onSplit: (progress) => tell({ type: 'split', progress })
});

// ------------------------------------------------------------------------------------ the takes

/**
 * All the songs first, then what comes after each, as the GPU has room for one of the two models. A
 * song that fails ends the making, not what was made: that is still split, and the job fails after.
 */
async function eachTake(
	bench: Bench,
	work: Work,
	arrived: (made: Made, take: number) => Promise<void>,
	then: (made: Made, take: number) => Promise<void>
): Promise<void> {
	const jobs = work.jobs!;
	const missing = jobs.slice(madeOf(work)).map((job) => job.music);
	// a server that can't would say so only when all is downloaded, or would not even do that
	if (!bench.strongTags && missing.some((music) => music.emphasis))
		throw new CodedError('server-no-strong-tags', 'The server’s info names no emphasis.');
	// everything first, also what is only needed at the end
	await bench.bring({
		selections: missing.map((music) => music.selection),
		splitter: bench.canSplit ? bench.tools.splitModel : null
	});
	let failure: Error | null = null;
	for (let i = work.landed; i < jobs.length && !failure; i++) {
		bench.tell({ type: 'take', take: i + 1, at: 'write' });
		try {
			// it may have been made before, and found no way into the project
			work.made[i] ??= await makeOne(bench, work, jobs[i]);
			await arrived(work.made[i], i);
			work.landed = i + 1;
			bench.found({ type: 'song', songId: work.made[i].song.id });
		} catch (e) {
			if (e instanceof CancelledError || !work.landed) throw e;
			failure = e instanceof Error ? e : new Error(String(e));
		}
	}
	for (; work.through < work.landed; work.through++) {
		bench.tell({ type: 'take', take: work.through + 1, at: 'split' });
		try {
			await then(work.made[work.through], work.through);
		} catch (e) {
			// what stopped the songs is the news, if anything did
			if (failure && !(e instanceof CancelledError)) break;
			throw e;
		}
	}
	if (failure) throw failure;
}

/** One song. What is made and can't be stored, as the storage is full, waits here for another try. */
async function makeOne(bench: Bench, work: Work, job: SongJob): Promise<Made> {
	const h = {
		...handlers(bench),
		onPainted: (sound: Unstored) => (work.unstored = sound)
	};
	try {
		const made = await make(bench.tools, job, h, bench.signal, work.unstored);
		work.unstored = null;
		return made;
	} catch (e) {
		if (asStudioError(e)?.code !== 'storage-full') work.unstored = null;
		throw e;
	}
}

/** Whether what plays in a run is missing or out of date, so that new takes are heard at once. */
function wantsNew(p: Project, run: Run): boolean {
	return sectionStates(p)
		.slice(run.first, run.last + 1)
		.some((s) => s.silent || s.open > 0 || s.reasons.length > 0);
}

// ------------------------------------------------------------------------------------ the band

async function makeBand(
	order: Extract<Order, { kind: 'song' | 'sections' }>,
	bench: Bench,
	work: Work
): Promise<void> {
	if (!work.jobs) {
		const p = bench.project();
		const whole = { first: 0, last: p.sections.length - 1 };
		const run = order.kind === 'song' ? whole : runOf(p, order.first, order.last)!;
		work.use = order.use === 'auto' ? wantsNew(p, run) : order.use;
		work.jobs = await bandWork(p, order, run, bench);
	}
	await eachTake(
		bench,
		work,
		(made) => bench.landQuietly((p) => placeMade(p, made)),
		async (made, take) => {
			const split = bench.canSplit
				? await splitStems(bench.tools, made, handlers(bench), bench.signal)
				: unsplit(made);
			const { ids } = work;
			await bench.land((p) => placeMade(p, split, { use: work.use && take === 0, ids }), {
				keep: (p) => placeMade(p, split, { hold: true, ids })
			});
		}
	);
}

/** In place where the project has a song they are in, else a song of these sections by themselves. */
async function bandWork(
	p: Project,
	order: Extract<Order, { kind: 'song' | 'sections' }>,
	run: Run,
	bench: Bench
): Promise<SongJob[]> {
	const { base, selection } = bench;
	const { takes, tune } = order;
	const how = { takes, tune, base, seeds: bench.seeds(takes) };
	if (order.kind === 'song') return bandJobs(p, selection, how);
	const { strength } = order;
	const pulled = strength
		? {
				...p,
				sections: p.sections.map((s, i) =>
					i >= run.first && i <= run.last ? { ...s, strength } : s
				)
			}
		: p;
	const answer = planRedo(pulled, run);
	const problems: NotInPlace[] = [];
	if ('plan' in answer) {
		const own = await bench.suits(answer.plan.splice.song.selection);
		if (own) return redoJobs(pulled, answer.plan, { ...how, selection: own });
		problems.push({ code: 'other-model' });
	} else problems.push(...answer.problems);
	// all of the song is no section of it: nothing to explain
	const whole = problems.some((problem) => problem.code === 'whole');
	if (!whole) bench.found({ type: 'not-in-place', problems });
	return bandJobs(pulled, selection, { ...how, ...(!whole && { run }) });
}

async function splitAgain(order: Extract<Order, { kind: 'split' }>, bench: Bench): Promise<void> {
	const p = bench.project();
	const song = p.songs.find((s) => s.id === order.songId)!;
	const made = madeBefore(p, song);
	if (!made) throw new CodedError('sound-missing');
	const splitModel = order.splitter ?? bench.tools.splitModel;
	await bench.bring({ selections: [], splitter: splitModel });
	const tools = { ...bench.tools, splitModel };
	const split = await splitStems(tools, made, handlers(bench), bench.signal);
	await bench.land((q) => placeMade(q, split));
	bench.found({ type: 'song', songId: song.id });
}

// ------------------------------------------------------------------------------------ a stem alone

async function makeStem(
	order: Extract<Order, { kind: 'stem' }>,
	bench: Bench,
	work: Work
): Promise<void> {
	if (!work.jobs) {
		if (order.notes.from === 'take') {
			const take = findTake(bench.project(), order.notes.takeId)?.take;
			if (take && !take.notes.length) await hearNotes(take.id, bench);
		}
		const p = bench.project();
		const run = runOf(p, order.first, order.last);
		if (!run) throw new Refused('gone');
		const track = p.tracks.find((t) => t.id === order.trackId);
		const { notes, takes, stem: kind } = order;
		const own = ownStyle({ kind, style: track?.style ?? '' }, p.style);
		work.use = order.use === 'auto' ? isStale(p, order.trackId, run) : order.use;
		work.jobs = soloJobs(p, bench.selection, {
			run,
			kind,
			style: order.style?.trim() || own,
			trackId: track?.id,
			lines: linesFor(p, order, run),
			takes,
			base: bench.base,
			seeds: bench.seeds(takes),
			...(notes.from === 'chords' && { density: notes.density, lineSeed: notes.seed })
		});
	}
	const put = (made: Made, take: number) => {
		// all of them on one clip, wherever the first ones are by now
		const siblings = work.made.map((m) => m.song.id);
		const how = { trackId: order.trackId ?? undefined, ids: work.ids, siblings };
		return bench.land((p) => placeMade(p, made, { ...how, use: work.use && take === 0 }), {
			keep: (p) => placeMade(p, made, { ...how, hold: true })
		});
	};
	/** What was heard of a take goes into the record of its song, wherever that is by now. */
	const heard = async (made: Made, take: number) => {
		work.made[take] = made;
		await bench.landQuietly((p) => setOutcome(p, made.song.id, made.song.outcome));
	};
	const how = [handlers(bench), bench.signal] as const;
	await eachTake(
		bench,
		work,
		async (made, take) => {
			// it can be heard at once, by the person before the program
			await put(made, take);
			await heard(await listenTo(bench.tools, made, ...how), take);
		},
		async (made, take) => {
			if (!bench.canSplit) return;
			const { clean } = order;
			const checked = await checkSolo(bench.tools, made, { clean }, ...how);
			if (clean) await put(checked, take);
			await heard(checked, take);
		}
	);
	await chooseBest(bench, work);
}

/** Whether what plays on a track in a run is out of date. */
function isStale(p: Project, trackId: string | null, run: Run): boolean {
	const track = p.tracks.find((t) => t.id === trackId);
	const ids = p.sections.slice(run.first, run.last + 1).map((s) => s.id);
	return !!track?.clips.some(
		(c) => c.sectionId !== null && ids.includes(c.sectionId) && staleReasons(p, track, c).length > 0
	);
}

/** Where the first of these takes is what plays, the best of them does: nobody has chosen it yet. */
async function chooseBest(bench: Bench, work: Work): Promise<void> {
	const [first] = work.made;
	const scores = work.made.map(({ song, tempo }) => scoreOf(song, driftOf(song, tempo)));
	const best = scores.indexOf(Math.max(...scores));
	if (best === 0) return;
	const id = work.made[best].song.id;
	const from = (songId: string) => (t: { origin: { type: string; songId?: string } }) =>
		t.origin.type === 'solo' && t.origin.songId === songId;
	const playing = (p: Project) =>
		p.tracks
			.flatMap((t) => t.clips)
			.filter((c) => {
				const now = activeTake(c);
				return now && from(first.song.id)(now);
			});
	// as loud as the one before it, each measured in its own clip
	const p = bench.project();
	const gains = new Map<string, number>();
	for (const c of playing(p)) {
		const take = c.takes.find(from(id));
		if (take) gains.set(c.id, await gainFor(bench.tools.sounds, p, c.id, take.id));
	}
	await bench.land(
		(q) =>
			playing(q).reduce((r, c) => {
				const take = c.takes.find(from(id));
				return take ? chooseTake(r, c.id, take.id, gains.get(c.id)) : r;
			}, q),
		{ again: (q) => isPlaced(q, id) }
	);
}

// ------------------------------------------------------------------------------------ listening

/** Seconds of a file its tempo and its key are measured on: enough, and it fits in memory. */
const MEASURED = 120;

async function hearNotes(takeId: string, bench: Bench): Promise<void> {
	const { analysis, tools, signal, tell } = bench;
	tell({ type: 'step', step: 'listen' });
	const p = bench.project();
	const found = findTake(p, takeId);
	const asset = p.assets.find((a) => a.id === found?.take.assetId);
	if (!found || !asset) throw new CodedError('sound-missing');
	const { clip, track, take } = found;
	const { from, to } = stretchOf(p, clip, take);
	const first = Math.floor(from * SAMPLE_RATE);
	const frames = Math.max(1, Math.min(asset.frames, Math.ceil(to * SAMPLE_RATE)) - first);
	const channels = await tools.sounds.readSound(asset.id, first, frames);
	const { notes: heard } = await analysis.hear(
		{ channels, sampleRate: SAMPLE_RATE },
		{ range: track.kind === 'bass' ? 'low' : 'normal' },
		{ signal, onProgress: (fraction) => tell({ type: 'fraction', fraction }) }
	);
	const notes = onTheGrid(p, clip, take, heard, first / SAMPLE_RATE);
	if (!notes.length) throw new CodedError('no-notes');
	await bench.land((q) => setNotes(q, takeId, notes));
	bench.found({ type: 'notes', takeId, count: notes.length });
}

async function measure(takeId: string, bench: Bench): Promise<void> {
	const { analysis, tools, signal, tell } = bench;
	tell({ type: 'step', step: 'listen' });
	const p = bench.project();
	const asset = p.assets.find((a) => a.id === findTake(p, takeId)?.take.assetId);
	if (!asset) throw new CodedError('sound-missing');
	const frames = Math.min(asset.frames, MEASURED * SAMPLE_RATE);
	const sound = {
		channels: await tools.sounds.readSound(asset.id, 0, frames),
		sampleRate: SAMPLE_RATE
	};
	const tempo = await analysis.tempo(sound, { signal });
	tell({ type: 'fraction', fraction: 0.5 });
	const key = await analysis.key(sound, { signal });
	bench.found({
		type: 'measured',
		measured: {
			assetId: asset.id,
			tempo: tempo.tempo,
			firstBeat: tempo.firstBeat,
			confidence: tempo.confidence,
			others: tempo.others,
			keys: key.ranking.slice(0, 3),
			keyConfidence: key.confidence
		}
	});
}
