// A job through the engine, the beat finder and the splitter, into the store. Nothing of a project
// is changed here: takes.ts places what comes out.
//
//   const made = await make(tools, job, handlers, signal);
//   project = placeMade(project, made);
//   project = placeMade(project, await splitStems(tools, made, handlers, signal));
//
// Of several takes all songs are made first and split after (state/recipes.ts): the GPU has room for
// the music's model or the splitter's, and each change loads one again.

import { CancelledError } from '../../yue2/cancelled';
import { FRAME_RATE, HOP, LATENT_DIM, SAMPLE_RATE } from '../../yue2/constants';
import { windowFrames } from '../../yue2/edit-request';
import type { MusicResult } from '../../yue2/edit-types';
import type { StudioAnalysis } from '../analysis/client';
import type { EngineHandlers, StudioEngine } from '../engine/types';
import {
	beatsPerBar,
	newId,
	secondsPerBeat,
	sectionBeats,
	type Asset,
	type Fit,
	type Outcome,
	type Song
} from '../model';
import type { SplitterId } from '../separation/catalog';
import type { SplitProgress, Splitter, Stem } from '../separation/splitter';
import { cutChords } from '../theory/spans';
import { silenceNewStart } from './ending';
import type { Made, SongJob, Splice, StemSound } from './jobs';
import { between, levelBeside, type StemLevel } from './levels';
import { beatsOf } from './request';
import { beatInto, beatSeconds, beatsIn, NEAR, ofBeats, songStarts, type SongBeat } from './songs';
import {
	cutSound,
	knownLatents,
	spliceLatents,
	spliceSound,
	spliceTokens,
	type Cut
} from './splice';
import { cutNotes } from './tunes';

/** What of store/assets.ts is used: the module itself does. */
export interface SoundStore {
	writeSound(planar: Float32Array, channels: 1 | 2): Promise<Asset>;
	readSound(id: string, from: number, frames: number): Promise<Float32Array[]>;
	readWholeSound(id: string): Promise<{ planar: Float32Array; info: Asset }>;
	writeLatents(songId: string, latents: Float32Array): Promise<void>;
	readLatents(songId: string): Promise<Float32Array | null>;
}

export interface MakeTools {
	engine: StudioEngine;
	analysis: Pick<StudioAnalysis, 'fit' | 'hear'>;
	splitter: Pick<Splitter, 'split' | 'release' | 'away'>;
	/** Which of its models splits. */
	splitModel: SplitterId;
	sounds: SoundStore;
}

export type MakeStep = 'music' | 'render' | 'fit' | 'split' | 'store';

export interface MakeHandlers extends EngineHandlers {
	onStep?(step: MakeStep): void;
	onSplit?(p: SplitProgress): void;
}

/** From this confidence on a measured fit is believed over what is known otherwise. */
export const SURE = 0.4;
/** And from this one on it can be said to somebody's face. */
const CERTAIN = 0.7;

/**
 * Further from where it should be than this, 2 s, no beat is believed to lie; nor by more than half
 * of what is before it, or a short section would be cut to nothing.
 */
const mostOff = (to: number) => Math.min(2 * FRAME_RATE, to / 2);

/** Sound a stem has beyond the sections it is for, for the crossfades with its neighbours: 1 s. */
const BESIDE = FRAME_RATE * HOP;
/** What the splitter hears around it, and that is cut off again: 3 s. */
const AROUND = 3 * SAMPLE_RATE;

function go(signal: AbortSignal | undefined) {
	if (signal?.aborted) throw new CancelledError();
}

/** Both halves of a planar stereo sound, as views. */
const sidesOf = (planar: Float32Array) => ({
	channels: [planar.subarray(0, planar.length / 2), planar.subarray(planar.length / 2)],
	sampleRate: SAMPLE_RATE
});

/** A sound that is made and has found no room in the storage yet. */
export interface Unstored {
	painted: Painted;
	lmSeed: number;
}

/**
 * Makes a job's song and stores its sound and latents. A band's stems are splitStems()'s work; an
 * instrument alone has its one stem already. `made`: the sound is here from the last time and only has
 * to be stored; `onPainted` gets it before that is tried.
 */
export async function make(
	tools: MakeTools,
	job: SongJob,
	h: MakeHandlers & { onPainted?: (made: Unstored) => void } = {},
	signal?: AbortSignal,
	made: Unstored | null = null
): Promise<Made> {
	go(signal);
	const { painted, lmSeed } = made ?? (await paint(tools, job, h, signal));
	go(signal);
	h.onPainted?.({ painted, lmSeed });
	h.onStep?.('store');
	const asset = await tools.sounds.writeSound(painted.sound, 2);
	const levels = job.stem ? await levelsOf(tools, job, painted) : undefined;
	const id = newId();
	if (painted.latents) await tools.sounds.writeLatents(id, painted.latents);
	const song: Song = {
		id,
		createdAt: Date.now(),
		kind: job.kind,
		selection: job.music.selection,
		request: { ...job.music.request, lmSeed, seed: painted.seed },
		abcIds: job.music.abcIds ?? null,
		tokens: painted.tokens,
		latents: painted.latents !== null,
		assetId: asset.id,
		...ofBeats(painted.beats),
		sections: job.sections,
		parentId: job.splice?.song.id ?? null,
		outcome: { share: null, heard: null, slip: painted.slip }
	};
	return {
		song,
		assets: [asset],
		tempo: job.form.tempo,
		made: job.made,
		madeFor: job.madeFor,
		fit: painted.newFit,
		parent: job.splice?.song ?? null,
		from: painted.from,
		to: painted.to,
		stems: job.stem ? [{ kind: job.stem, asset, from: 0, levels }] : []
	};
}

async function paint(
	tools: MakeTools,
	job: SongJob,
	h: MakeHandlers,
	signal?: AbortSignal
): Promise<Unstored> {
	const { engine } = tools;
	// one GPU, and room on it for one of the two
	if (engine.place === 'browser') await tools.splitter.release();
	h.onStep?.('music');
	const music = await engine.music(job.music, h, signal);
	const painted = job.splice
		? await paintInto(tools, job, job.splice, music, h, signal)
		: await paintAll(tools, job, music, h, signal);
	// a song of the band's that ends here, and doesn't go on as it was
	if (job.kind === 'band' && (job.splice?.resume ?? null) === null) {
		const end = songStarts({ ...job, request: job.music.request }, job.form.meter).at(-1)!;
		const { fit } = painted.beats.at(-1)!;
		silenceNewStart(painted.sound, beatSeconds(fit, end, job.form.tempo));
	}
	return { painted, lmSeed: music.lmSeed };
}

/** How loud a part made alone is in each section, beside what plays there. */
async function levelsOf({ sounds }: MakeTools, job: SongJob, { sound, newFit }: Painted) {
	const levels: (StemLevel | null)[] = [];
	let start = 0;
	for (const [i, s] of job.sections.entries()) {
		const end = start + sectionBeats(s, job.form.meter);
		const own = between(sound, newFit, [start, end], job.form.tempo);
		levels.push(await levelBeside(sounds, own, job.replaces[i]));
		start = end;
	}
	return levels;
}

export interface Painted {
	tokens: number[];
	sound: Float32Array;
	latents: Float32Array | null;
	seed: number;
	/** Of the whole song, and where they are in what is new in it. */
	beats: SongBeat[];
	newFit: Fit;
	from: number;
	to: number;
	/** Song.outcome.slip */
	slip: number | null;
}

async function paintAll(
	{ engine, analysis }: MakeTools,
	job: SongJob,
	{ tokens, lmSeed }: MusicResult,
	h: MakeHandlers,
	signal?: AbortSignal
): Promise<Painted> {
	const { selection, request, abcIds } = job.music;
	h.onStep?.('render');
	const made = await engine.render(
		{ selection, request: { ...request, lmSeed }, abcIds, tokens },
		h,
		signal
	);
	h.onStep?.('fit');
	const fit = await analysis.fit(sidesOf(made.audio), job.score, { signal });
	return {
		tokens,
		sound: made.audio,
		latents: made.latents,
		seed: made.seed,
		beats: beatsIn({ fit }),
		newFit: fit,
		from: 0,
		to: tokens.length,
		slip: null
	};
}

/** Paints only what is new, on what is there. */
async function paintInto(
	{ engine, analysis, sounds }: MakeTools,
	job: SongJob,
	splice: Splice,
	{ tokens: draft, lmSeed }: MusicResult,
	h: MakeHandlers,
	signal?: AbortSignal
): Promise<Painted> {
	const { song, keep, resume } = splice;
	const { selection, request } = job.music;
	if (resume !== null && draft.length < splice.end)
		throw new Error('The model stopped before the end of what was to be made. Try again.');
	const old = (await sounds.readWholeSound(song.assetId)).planar;
	const read = song.latents ? await sounds.readLatents(song.id) : null;
	const latents = read?.length === song.tokens.length * LATENT_DIM ? read : null;

	let to = resume === null ? draft.length : splice.end;
	let heard: Fit | null = null;
	if (keep === 0 && resume !== null) {
		// Nothing led into it, so it set off when it liked, and what follows must not come early or
		// late for it: where its last beat lies decides where the old song goes on. That is heard best
		// in the draft by itself, which plays on into what follows
		h.onStep?.('render');
		const alone = await engine.render(
			{ selection, request: { ...request, lmSeed }, tokens: draft },
			h,
			signal
		);
		h.onStep?.('fit');
		heard = await analysis.fit(sidesOf(alone.audio), job.score, { signal });
		const join = joinFrame(job, splice, heard);
		if (Math.abs(join - to) > mostOff(to) || join > draft.length)
			heard = { ...heard, confidence: 0 };
		else if (heard.confidence >= SURE) to = join;
	}
	const cut: Cut = { from: keep, to, resume };
	const tokens = spliceTokens(draft, song.tokens, cut);
	const { lo, hi } = windowFrames(cut, tokens.length);
	h.onStep?.('render');
	const made = await engine.render(
		{
			selection,
			request: { ...request, lmSeed },
			tokens,
			window: {
				from: cut.from,
				to: cut.to,
				...(latents && { known: knownLatents(latents, cut, lo, hi) })
			}
		},
		h,
		signal
	);
	const { own, beats } = beatsAfter(job, splice, to, heard);
	const sound = spliceSound(made, old, cut);
	return {
		tokens,
		sound,
		latents: latents && spliceLatents(made.latents, latents, cut),
		seed: made.seed,
		beats,
		newFit: own.fit,
		from: cut.from,
		to: cut.to,
		// a new start was moved until its end is in time
		slip: keep === 0 ? null : await slipAt(analysis, job, sound, own.fit, h, signal)
	};
}

/**
 * The beats of the song with the new music in it, and the new music's own. It keeps that of what it
 * goes on from; a new start has one of its own, as it was `heard` by itself, or else that of what
 * was there, no surer than that. What follows is where the cut has put it.
 */
function beatsAfter(
	{ sections, made, form }: SongJob,
	{ song, keep, resume }: Splice,
	to: number,
	heard: Fit | null
): { own: SongBeat; beats: SongBeat[] } {
	const start = beatsOf(sections.slice(0, made.first), form.meter);
	const until = start + beatsOf(sections.slice(made.first, made.last + 1), form.meter);
	const led = beatInto(song, start);
	const guess = (sure: number) => ({ ...led.fit, confidence: Math.min(led.fit.confidence, sure) });
	const own: SongBeat = heard
		? { id: newId(), until, fit: heard.confidence >= SURE ? heard : guess(heard.confidence) }
		: { ...led, until };
	const old = beatsIn(song);
	const before = old.filter((b) => b.until < start - NEAR);
	if (resume === null) return { own, beats: [...before, { ...own, until: Infinity }] };
	const resumed =
		songStarts(song, form.meter).at(-1)! - beatsOf(sections.slice(made.last + 1), form.meter);
	const later = until - resumed;
	const seconds = (to - resume) / FRAME_RATE;
	const after = old
		.filter((b) => b.until > resumed + NEAR)
		.map(({ id, until, fit }): SongBeat => {
			// in one beat with the new music it is where that beat has it, to the nearest frame
			const stays = keep > 0 && id === led.id;
			const offset = fit.offset + seconds - later * secondsPerBeat(form.tempo) * fit.rate;
			return { id, until: until + later, fit: stays ? fit : { ...fit, offset } };
		});
	const beats = [...before, own, ...after];
	return { own, beats: beats.filter((b, i) => b.id !== beats[i + 1]?.id) };
}

/** The end of a stretch is listened to for so many beats, and for no fewer than those. */
const LISTEN = 16;
const LEAST = 12;
/** Off by this much at its end, a stretch is said to run away: 50 ms. Most are within 10. */
const ASTRAY = 0.05;

/**
 * How far from the song's beat the new music has got by its end. It goes on from a kept beat and
 * mostly holds it; one of eleven ran 77 ms ahead in eight bars, by its tokens, and what follows it
 * then came late. null: nobody can say.
 */
async function slipAt(
	analysis: MakeTools['analysis'],
	job: SongJob,
	sound: Float32Array,
	song: Fit,
	h: MakeHandlers,
	signal?: AbortSignal
): Promise<number | null> {
	const { tempo, meter } = job.form;
	const bar = beatsPerBar(meter);
	const beats = newBeats(job);
	const start = Math.max(0, beats - Math.ceil(LISTEN / bar) * bar);
	if (beats - start < LEAST || song.confidence < SURE) return null;
	h.onStep?.('fit');
	const before = beatsOf(job.sections.slice(0, job.made.first), meter);
	const channels = between(sound, song, [before + start, before + beats], tempo);
	const { chords, notes = [] } = job.score;
	const score = {
		// as the song has it: the rate that is left is the new music's own
		tempo: tempo / song.rate,
		meter,
		chords: cutChords(chords, start, beats),
		notes: cutNotes(notes, start, beats)
	};
	const long = (beats - start) * secondsPerBeat(score.tempo);
	try {
		const sides = { channels, sampleRate: SAMPLE_RATE };
		const fit = await analysis.fit(sides, score, { signal, reach: 0.03 });
		return fit.confidence >= CERTAIN ? fit.offset + long * (fit.rate - 1) : null;
	} catch (err) {
		if (err instanceof CancelledError) throw err;
		// the music is made: it is not lost because nobody could check it
		console.warn('The end of a section could not be listened to.', err);
		return null;
	}
}

/** Whether a section made again gets out of time by its end: say so, or try again. */
export const runsAway = ({ slip }: Pick<Outcome, 'slip'>): boolean =>
	slip !== null && Math.abs(slip) > ASTRAY;

/** Beats of the new music. */
const newBeats = ({ sections, made, form }: SongJob) =>
	beatsOf(sections.slice(made.first, made.last + 1), form.meter);

/** Where a new start of a song ends, for the first beat after it to come in time. */
function joinFrame(job: SongJob, { upbeat }: Splice, heard: Fit): number {
	const beat = beatSeconds(heard, newBeats(job), job.form.tempo);
	return Math.round((beat - upbeat) * FRAME_RATE);
}

// ------------------------------------------------------------------------------------ stems

/** The stems of what is new in a song, stored. Splitting again, with another model, is fine. */
export async function splitStems(
	tools: MakeTools,
	made: Made,
	h: MakeHandlers = {},
	signal?: AbortSignal
): Promise<Made> {
	go(signal);
	const own = made.assets[0];
	const from = Math.max(0, made.from * HOP - BESIDE);
	const to = Math.min(own.frames, made.to * HOP + BESIDE);
	const parts = await splitSound(tools, own, from, to, h, signal);
	h.onStep?.('store');
	const stems: StemSound[] = [];
	// each let go of as soon as it is stored: those of a long song are 100 MB and more
	for (let part = parts.shift(); part; part = parts.shift()) {
		const { kind, audio } = part;
		go(signal);
		const asset = await tools.sounds.writeSound(audio, 2);
		stems.push({ kind, asset, from: from / SAMPLE_RATE });
	}
	return { ...made, assets: [own, ...stems.map((s) => s.asset)], stems };
}

/** Samples [from, to) of a stored sound, split, with what lies around them heard as well. */
export async function splitSound(
	{ engine, splitter, splitModel, sounds }: MakeTools,
	sound: Asset,
	from: number,
	to: number,
	h: MakeHandlers = {},
	signal?: AbortSignal
): Promise<Stem[]> {
	// a server on this machine has the page's own GPU, but for its own splitter it sees to that itself; one
	// elsewhere takes no notice
	if (!splitter.away) await engine.release();
	h.onStep?.('split');
	const lo = Math.max(0, from - AROUND);
	const length = Math.min(sound.frames, to + AROUND) - lo;
	const { stems } = await splitter.split({
		audio: await readPlanar(sounds, sound.id, lo, length),
		model: splitModel,
		onProgress: (p) => h.onSplit?.(p),
		signal
	});
	if (from === lo && to === lo + length) return stems;
	// one after the other, so that never more than one is there twice
	const out: Stem[] = [];
	for (let stem = stems.shift(); stem; stem = stems.shift())
		out.push({ kind: stem.kind, audio: cutSound(stem.audio, from - lo, to - lo) });
	return out;
}

/** Samples of a stored sound as the splitter takes them: planar, in stereo. */
async function readPlanar(
	sounds: SoundStore,
	id: string,
	from: number,
	frames: number
): Promise<Float32Array> {
	const channels = await sounds.readSound(id, from, frames);
	const audio = new Float32Array(2 * frames);
	audio.set(channels[0]);
	audio.set(channels[1] ?? channels[0], frames);
	return audio;
}

/** The song unsplit, as one stem: for someone who would rather not load a splitter. */
export function unsplit(made: Made): Made {
	return { ...made, stems: [{ kind: 'other', asset: made.assets[0], from: 0 }] };
}
