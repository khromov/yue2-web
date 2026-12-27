// A job as POSTed, checked field by field: the body is untrusted. Only known fields are copied,
// each of the type it must have, then the app's own validation (yue2/request.ts, edit-request.ts)
// and this server's limits.

import { descriptor as mockEngine } from '../../src/lib/engines/mock/descriptor';
import { unpackWindow } from '../../src/lib/remote/codec';
import type { ApiError, SongJob } from '../../src/lib/remote/protocol';
import type { SplitterId } from '../../src/lib/studio/separation/catalog';
import type { DecoderId, ModelFamily } from '../../src/lib/yue2/backend';
import { CODEC_SIZE, CONTEXT, FRAME_RATE, VOCAB_SIZE } from '../../src/lib/yue2/constants';
import type { Emphasis, MusicJob, RenderJob, RenderWindow } from '../../src/lib/yue2/edit-types';
import { validateMusicJob, validateRenderJob } from '../../src/lib/yue2/edit-request';
import type { Selection } from '../../src/lib/yue2/pipeline';
import type { Cot } from '../../src/lib/yue2/prompt';
import { validateRequest, type GenerateRequest } from '../../src/lib/yue2/request';
import type { SamplingParams } from '../../src/lib/yue2/sampling';
import type { Solver } from '../../src/lib/yue2/solver';
import type { Config } from './config';

/** What to make, checked, held to this server's limits and unpacked. */
export type MakeSpec = (
	SongJob | ({ kind: 'music' } & MusicJob) | ({ kind: 'render' } & RenderJob)
) & {
	/** What the server held to its limits, said in the run's log when it starts. */
	notes?: string[];
};

/** A sound to take apart: `audio` is the file it came in, in the job's folder. */
export interface SplitSpec {
	kind: 'split';
	splitter: SplitterId;
	audio: string;
	notes?: undefined;
}

export type JobSpec = MakeSpec | SplitSpec;

const MAX_STYLE = 2_000;
const MAX_TEXT = 20_000;
/** More than there are bars in the longest song. */
const MAX_SPANS = 500;
const MAX_EMPHASIS = 8;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);

class Invalid extends Error {}

function str(o: Obj, k: string, max: number): string {
	const v = o[k];
	if (typeof v !== 'string') throw new Invalid(`“${k}” must be text.`);
	if (v.length > max) throw new Invalid(`“${k}” is longer than ${max} characters.`);
	return v;
}
function num(o: Obj, k: string): number {
	const v = o[k];
	if (typeof v !== 'number' || !Number.isFinite(v)) throw new Invalid(`“${k}” must be a number.`);
	return v;
}
function int(o: Obj, k: string, min: number, max: number): number {
	const v = o[k];
	if (!isInt(v) || v < min || v > max)
		throw new Invalid(`“${k}” must be a whole number from ${min} to ${max}.`);
	return v;
}
function ints(v: unknown, k: string, max: number, below: number): number[] {
	if (!Array.isArray(v) || v.length > max || !v.every((x) => isInt(x) && x >= 0 && x < below))
		throw new Invalid(`“${k}” must be a list of at most ${max} token ids.`);
	return v as number[];
}

function sampling(v: unknown, k: string): SamplingParams {
	if (!isObj(v)) throw new Invalid(`“${k}” must be an object.`);
	return {
		temperature: num(v, 'temperature'),
		topP: num(v, 'topP'),
		topK: num(v, 'topK'),
		repetitionPenalty: num(v, 'repetitionPenalty'),
		penaltyWindow: num(v, 'penaltyWindow'),
		minTokens: num(v, 'minTokens'),
		maxTokens: num(v, 'maxTokens')
	};
}

function request(v: unknown): GenerateRequest {
	if (!isObj(v)) throw new Invalid('“request” must be an object.');
	const cfgLyrics = v.cfgLyrics;
	const r: GenerateRequest = {
		style: str(v, 'style', MAX_STYLE),
		lyrics: str(v, 'lyrics', MAX_TEXT),
		cot: str(v, 'cot', 16) as Cot,
		abc: str(v, 'abc', MAX_TEXT),
		duration: num(v, 'duration'),
		cfgScale: num(v, 'cfgScale'),
		cfgLyrics: cfgLyrics === null ? null : num(v, 'cfgLyrics'),
		abcSampling: sampling(v.abcSampling, 'abcSampling'),
		semanticSampling: sampling(v.semanticSampling, 'semanticSampling'),
		steps: num(v, 'steps'),
		solver: str(v, 'solver', 16) as Solver,
		lmSeed: num(v, 'lmSeed'),
		seed: num(v, 'seed'),
		scoreGuard: v.scoreGuard === true,
		planRetries: num(v, 'planRetries')
	};
	if (v.semanticTokens !== undefined && v.semanticTokens !== null)
		r.semanticTokens = ints(v.semanticTokens, 'semanticTokens', CONTEXT, CODEC_SIZE);
	if (v.fast !== undefined) {
		if (typeof v.fast !== 'boolean') throw new Invalid('“fast” must be true or false.');
		r.fast = v.fast;
	}
	return r;
}

/** A list of objects, each copied by `item`. */
function objects<T>(v: unknown, k: string, max: number, item: (o: Obj) => T): T[] {
	if (!Array.isArray(v) || v.length > max || !v.every(isObj))
		throw new Invalid(`“${k}” must be a list of at most ${max} objects.`);
	return v.map(item);
}

const given = (v: unknown) => v !== undefined && v !== null;

function musicJob(body: Obj, sel: Selection): MusicJob {
	const job: MusicJob = { selection: sel, request: request(body.request) };
	// the job brings its tokens beside the request
	delete job.request.semanticTokens;
	if (given(body.keep)) job.keep = ints(body.keep, 'keep', CONTEXT, CODEC_SIZE);
	if (given(body.guidance))
		job.guidance = objects(body.guidance, 'guidance', MAX_SPANS, (o) => ({
			from: num(o, 'from'),
			cfgScale: num(o, 'cfgScale'),
			cfgLyrics: o.cfgLyrics === null ? null : num(o, 'cfgLyrics')
		}));
	if (given(body.emphasis))
		job.emphasis = objects(body.emphasis, 'emphasis', MAX_EMPHASIS, (o) => ({
			kind: str(o, 'kind', 16) as Emphasis['kind'],
			text: str(o, 'text', MAX_STYLE),
			weight: num(o, 'weight')
		}));
	return job;
}

function renderJob(body: Obj, sel: Selection): RenderJob {
	const tokens = ints(body.tokens, 'tokens', CONTEXT, CODEC_SIZE);
	const job: RenderJob = { selection: sel, request: request(body.request), tokens };
	delete job.request.semanticTokens;
	if (given(body.window)) job.window = renderWindow(body.window, tokens.length);
	return job;
}

/** A window of a song of `frames` frames, its known latents unpacked. */
function renderWindow(v: unknown, frames: number): RenderWindow {
	if (!isObj(v)) throw new Invalid('“window” must be an object.');
	// in range before anything is made of the size they say
	const from = int(v, 'from', 0, frames - 1);
	const wire = {
		from,
		to: int(v, 'to', from + 1, frames),
		margin: int(v, 'margin', 0, CONTEXT),
		...(given(v.known) && { known: str(v, 'known', Infinity) })
	};
	const window = unpackWindow(wire, frames);
	if (!window) throw new Invalid('“known” must be the latents of the window’s margins.');
	return window;
}

/** The mock engine is the app's: Blood has none. */
export const runsMock = (cfg: Pick<Config, 'allowMock' | 'engine'>) =>
	cfg.allowMock && cfg.engine === 'webgpu';

/** The selection, if this server runs it. It names the model files, whichever engine reads them. */
function selection(v: unknown, cfg: Config): Selection | ApiError {
	if (!isObj(v)) throw new Invalid('“selection” must be an object.');
	const s: Selection = {
		engine: str(v, 'engine', 32) as Selection['engine'],
		model: str(v, 'model', 32) as ModelFamily,
		weights: str(v, 'weights', 32),
		decoder: str(v, 'decoder', 32) as DecoderId
	};
	const no = (error: string): ApiError => ({ error, code: 'not-offered' });
	// own keys only: "constructor" or "__proto__" name no model
	const own = <T>(o: Partial<Record<string, T>>, k: string): T | undefined =>
		Object.hasOwn(o, k) ? o[k] : undefined;
	if (s.engine === 'mock') {
		if (!runsMock(cfg)) return no('This server doesn’t run the mock engine.');
		const ok =
			own(mockEngine.models, s.model)?.some((w) => w.id === s.weights) &&
			mockEngine.decoders.some((d) => d.id === s.decoder);
		return ok ? s : no('Not a mock engine selection.');
	}
	if (s.engine !== 'webgpu-gguf') return no('This server runs only the WebGPU · GGUF engine.');
	const weights = own(cfg.models, s.model);
	if (!weights) return no(`This server doesn’t run the model “${s.model}”.`);
	if (!weights.includes(s.weights))
		return no(`This server runs ${s.model} with ${weights.join(' or ')} only.`);
	if (!cfg.decoders.includes(s.decoder))
		return no(`This server runs the decoder ${cfg.decoders.join(' or ')} only.`);
	return s;
}

/**
 * Hold a request to this server's limits, in place: what one job may take of the GPU (the song's
 * length, the sound steps, the score's budget and retries, a replay's length). A request past
 * them is made smaller, not refused (its visitor has already paid the proof of work); the notes
 * say what changed, in the run's log.
 */
function limit(req: GenerateRequest, cfg: Config): string[] {
	const notes: string[] = [];
	if (req.duration > cfg.maxDuration) {
		notes.push(`This server makes songs of up to ${cfg.maxDuration} s: the length is held there.`);
		req.duration = cfg.maxDuration;
	}
	if (req.steps > cfg.maxSteps) {
		notes.push(`This server runs up to ${cfg.maxSteps} sound steps: ${req.steps} asked.`);
		req.steps = cfg.maxSteps;
	}
	const abc = req.abcSampling;
	if (abc.maxTokens > cfg.maxScoreTokens) {
		notes.push(`This server writes scores of up to ${cfg.maxScoreTokens} tokens.`);
		abc.maxTokens = cfg.maxScoreTokens;
		abc.minTokens = Math.min(abc.minTokens, abc.maxTokens);
	}
	if (req.planRetries > cfg.maxPlanRetries) {
		notes.push(`This server writes a broken score again at most ${cfg.maxPlanRetries} times.`);
		req.planRetries = cfg.maxPlanRetries;
	}
	// a replay's music is as long as its tokens: the length limit holds for it too
	const frames = Math.floor(cfg.maxDuration * FRAME_RATE);
	if (req.semanticTokens && req.semanticTokens.length > frames) {
		notes.push(`This server makes songs of up to ${cfg.maxDuration} s: the replay is cut there.`);
		req.semanticTokens = req.semanticTokens.slice(0, frames);
	}
	return notes;
}

const KINDS = ['plan', 'generate', 'music', 'render'] as const;

/** A studio job this server would make shorter than its tokens: refused, for they are never cut. */
function tooLong(spec: MakeSpec, cfg: Config): string | null {
	if (spec.kind === 'render' && spec.tokens.length > cfg.maxDuration * FRAME_RATE)
		return `This server makes songs of up to ${cfg.maxDuration} s.`;
	if (spec.kind !== 'music' || !spec.keep) return null;
	const { duration, semanticSampling } = spec.request;
	const room = Math.min(semanticSampling.maxTokens, Math.floor(duration * FRAME_RATE));
	return spec.keep.length + 1 < room
		? null
		: `The ${spec.keep.length} kept frames leave no room for new music in a song of ${room}.`;
}

export function parseJob(body: unknown, cfg: Config): MakeSpec | ApiError {
	const bad = (error: string): ApiError => ({ error, code: 'bad-request' });
	try {
		if (!isObj(body)) return bad('The body must be a JSON object.');
		const kind = KINDS.find((k) => k === body.kind);
		if (!kind) return bad(`“kind” must be one of ${KINDS.join(', ')}.`);
		const sel = selection(body.selection, cfg);
		if ('code' in sel) return sel;
		const spec: MakeSpec =
			kind === 'music'
				? { kind, ...musicJob(body, sel) }
				: kind === 'render'
					? { kind, ...renderJob(body, sel) }
					: { kind, selection: sel, request: request(body.request) };
		if (kind !== 'plan' && given(body.abcIds))
			spec.abcIds = ints(body.abcIds, 'abcIds', CONTEXT, VOCAB_SIZE);
		const req = spec.request;
		const problem =
			spec.kind === 'music'
				? validateMusicJob(spec)
				: spec.kind === 'render'
					? validateRenderJob(spec)
					: validateRequest(req);
		if (problem) return bad(problem);
		if (req.abcSampling.maxTokens > CONTEXT || req.semanticSampling.maxTokens > CONTEXT)
			return bad(`A token budget is larger than the context (${CONTEXT}).`);
		if (kind === 'plan' && req.cot === 'off') return bad('No score is written in “off” mode.');
		spec.notes = limit(req, cfg);
		const long = tooLong(spec, cfg);
		return long ? bad(long) : spec;
	} catch (e) {
		if (e instanceof Invalid) return bad(e.message);
		throw e;
	}
}
