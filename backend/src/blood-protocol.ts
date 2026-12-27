// What this server and the Blood engine's process (`yue2-app engine`, `yue2 engine`) say to each other: one JSON
// value a line, orders on its stdin and reports on its stdout. A variant without fields is its
// name ("Cancel"), one with fields an object with that one key ({"Make":{"job":{…}}}).

import { FRAME_RATE } from '../../src/lib/yue2/constants';
import { withoutEmphasis } from '../../src/lib/yue2/edit-request';
import type { MusicJob } from '../../src/lib/yue2/edit-types';
import { defaultGuidance } from '../../src/lib/yue2/prompt';
import type { GenerateRequest } from '../../src/lib/yue2/request';
import type { SamplingParams } from '../../src/lib/yue2/sampling';

/** What every job names: the model files, its request (requestFile) and where its results go. */
interface JobBase {
	model: string;
	decoder: string;
	request: string;
	fast: boolean;
	folder: string;
	/** The exact ids of the request's score, when they are known. An older engine makes a song without. */
	abc_ids: number[] | null;
}

interface MusicFields extends JobBase {
	keep: number[];
	guidance: { from: number; cfg_scale: number; cfg_lyrics: number }[];
}

export type BloodOrder =
	/** A whole song into `song.wav` and `song.json`, or its score alone. */
	| { Make: { job: JobBase & { plan: boolean } } }
	/** Music tokens, after the kept ones, into `tokens.json`. */
	| { Music: { job: MusicFields } }
	/**
	 * The same with tags or lines made stronger: for each the style and the lyrics without it. An
	 * engine from before it answers that it can't read the order (a field more it would pass over).
	 */
	| {
			Emphasised: {
				job: MusicFields;
				emphasis: { style: string; lyrics: string; weight: number }[];
			};
	  }
	/** The sound of the tokens in the file `tokens`, into `audio.f32` and `latents.f32`. */
	| {
			Render: {
				job: JobBase & {
					tokens: string;
					window: { from: number; to: number; margin: number; known: string | null } | null;
				};
			};
	  }
	/** A sound's stems, each into a file of its name in `folder`: an engine whose `tools` say it can. */
	| { Split: { job: { model: string; audio: string; folder: string } } }
	| 'Cancel';

export type BloodStage =
	'Open' | 'LoadMusic' | 'Score' | 'Music' | 'LoadSound' | 'Sound' | 'LoadDecoder' | 'Decode';

export interface BloodScore {
	score: string;
	truncated: boolean;
	/** Its exact ids; missing when they are the text's own, are not known, or the engine is an older one. */
	abc_ids?: number[] | null;
}

/** The reports that go with a job, and those that end one. */
export interface BloodReports {
	Begin: { stage: BloodStage };
	Progress: { stage: BloodStage; done: number; total: number };
	/** More of the score, or its beginning when it is `fresh`. */
	Score: { text: string; fresh: boolean };
	Note: { text: string };
	/** Its own shaders don't do on this GPU: the C++ engine works, or is `missing`, with where it isn't. */
	Fallback: { why: 'SelfTest' | 'Gpu'; detail: string; missing: string | null };
	Planned: BloodScore;
	Song: { made: BloodScore & { lm_seed: number; seed: number } };
	Wrote: { kept: number; lm_seed: number; truncated: boolean };
	Painted: { audio_from: number; audio_frames: number; seed: number };
	/** In windows of the sound. */
	Splitting: { done: number; total: number };
	Stems: null;
	Failed: { why: string };
	Stopped: null;
}

/** One report, taken apart: its name and its fields. */
export type BloodReport = {
	[K in keyof BloodReports]: { type: K; body: BloodReports[K] };
}[keyof BloodReports];

const NAMES = new Set<string>([
	'Begin',
	'Progress',
	'Score',
	'Note',
	'Fallback',
	'Planned',
	'Song',
	'Wrote',
	'Painted',
	'Splitting',
	'Stems',
	'Failed',
	'Stopped'
] satisfies (keyof BloodReports)[]);

/** A line of the engine's stdout; null when it is no report this server knows. */
export function parseReport(line: string): BloodReport | null {
	let v: unknown;
	try {
		v = JSON.parse(line);
	} catch {
		return null;
	}
	const [type, body] =
		typeof v === 'string'
			? [v, null]
			: (typeof v === 'object' && v !== null && Object.entries(v)[0]) || ['', null];
	return NAMES.has(type) ? ({ type, body } as BloodReport) : null;
}

const sampling = (s: SamplingParams) => ({
	temperature: s.temperature,
	top_p: s.topP,
	top_k: s.topK,
	repetition_penalty: s.repetitionPenalty,
	penalty_window: s.penaltyWindow,
	min_tokens: s.minTokens,
	max_tokens: s.maxTokens
});

/**
 * Guidance with nothing left to the engine: its default for "none asked" is another than the
 * web's. The lyrics' own is the style's where they have none.
 */
function scales(
	req: Pick<GenerateRequest, 'cot'>,
	{ cfgScale, cfgLyrics }: Pick<GenerateRequest, 'cfgScale' | 'cfgLyrics'>
) {
	const cfg_scale = cfgScale < 0 ? defaultGuidance(req.cot) : cfgScale;
	return { cfg_scale, cfg_lyrics: cfgLyrics ?? cfg_scale };
}

/**
 * A song's length for the engine to count the same music frames in as the web does. It counts them
 * in 32-bit floats, where the 1680 of 67.2 s are 1679 and a bit: the middle of a frame has only one
 * answer.
 */
const midFrame = (seconds: number) => (Math.floor(seconds * FRAME_RATE) + 0.5) / FRAME_RATE;

/**
 * The request as the engine reads it (yue2.cpp's request file), as text. Everything is said, also
 * what is the web's default: the engine has defaults of its own (32 Heun steps, for one). Seeds
 * must be drawn already: it takes none that isn't.
 */
export function requestFile(req: GenerateRequest): string {
	if (req.lmSeed < 0 || req.seed < 0) throw new Error('The seeds are not drawn.');
	// a replay without a score is one of a song made without a score, as the web's pipeline has it
	const replay = !!req.semanticTokens?.length;
	const cot = replay && !req.abc.trim() ? 'off' : req.cot;
	return JSON.stringify({
		// a lone surrogate is no text to the engine's parser: what the web's encoder makes of it
		style: req.style.toWellFormed(),
		lyrics: req.lyrics.toWellFormed(),
		cot,
		abc: req.abc.trim() ? req.abc.toWellFormed() : '',
		duration: midFrame(req.duration),
		...scales({ cot }, req),
		abc_sampling: sampling(req.abcSampling),
		semantic_sampling: sampling(req.semanticSampling),
		steps: req.steps,
		solver: req.solver,
		lm_seed: req.lmSeed,
		seed: req.seed,
		score_guard: req.scoreGuard,
		score_fill: false,
		plan_retries: req.planRetries,
		plan_only: false,
		...(replay && { semantic_tokens: req.semanticTokens!.join(',') }),
		// float samples, at the level the decoder gave them: the 16 and 24-bit formats turn a loud
		// song down
		output_format: 'wav32'
	});
}

/** The guidance spans of a music job; none: the request's own throughout. */
export function guidanceSpans(job: Pick<MusicJob, 'request' | 'guidance'>) {
	return (job.guidance ?? []).map((s) => ({ from: s.from, ...scales(job.request, s) }));
}

/** What of a job's prompt pulls harder, as the engine has it: by the prompt without it. */
export function emphasisOf(job: Pick<MusicJob, 'request' | 'emphasis'>) {
	return (job.emphasis ?? []).flatMap((e) => {
		const without = e.weight === 0 ? null : withoutEmphasis(job.request, e);
		if (!without) return [];
		const { style, lyrics } = without;
		return [{ style: style.toWellFormed(), lyrics: lyrics.toWellFormed(), weight: e.weight }];
	});
}
