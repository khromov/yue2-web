// A job as POSTed, checked field by field: the body is untrusted. Only known fields are copied,
// each of the type it must have, then the app's own validateRequest() and this server's limits.

import { descriptor as mockEngine } from '../../src/lib/engines/mock/descriptor';
import type { ApiError, JobKind } from '../../src/lib/remote/protocol';
import type { DecoderId, ModelFamily } from '../../src/lib/yue2/backend';
import { CONTEXT, FRAME_RATE, VOCAB_SIZE } from '../../src/lib/yue2/constants';
import type { Selection } from '../../src/lib/yue2/pipeline';
import type { Cot } from '../../src/lib/yue2/prompt';
import { validateRequest, type GenerateRequest } from '../../src/lib/yue2/request';
import type { SamplingParams } from '../../src/lib/yue2/sampling';
import type { Solver } from '../../src/lib/yue2/solver';
import type { Config } from './config';

export interface JobSpec {
	kind: JobKind;
	selection: Selection;
	request: GenerateRequest;
	abcIds?: number[];
	/** What the server held to its limits, said in the run's log when it starts. */
	notes?: string[];
}

const MAX_STYLE = 2_000;
const MAX_TEXT = 20_000;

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
		r.semanticTokens = ints(v.semanticTokens, 'semanticTokens', CONTEXT, 32768);
	if (v.fast !== undefined) {
		if (typeof v.fast !== 'boolean') throw new Invalid('“fast” must be true or false.');
		r.fast = v.fast;
	}
	return r;
}

/** The selection, if this server runs it. */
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
		if (!cfg.allowMock) return no('This server doesn’t run the mock engine.');
		const ok =
			own(mockEngine.models, s.model)?.some((w) => w.id === s.weights) &&
			mockEngine.decoders.some((d) => d.id === s.decoder);
		return ok ? s : no('Not a mock engine selection.');
	}
	if (s.engine !== 'webgpu-gguf') return no(`This server runs only the WebGPU · GGUF engine.`);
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

export function parseJob(body: unknown, cfg: Config): JobSpec | ApiError {
	const bad = (error: string): ApiError => ({ error, code: 'bad-request' });
	try {
		if (!isObj(body)) return bad('The body must be a JSON object.');
		const kind = body.kind;
		if (kind !== 'plan' && kind !== 'generate') return bad('“kind” must be plan or generate.');
		const sel = selection(body.selection, cfg);
		if ('code' in sel) return sel;
		const req = request(body.request);
		const problem = validateRequest(req);
		if (problem) return bad(problem);
		if (req.abcSampling.maxTokens > CONTEXT || req.semanticSampling.maxTokens > CONTEXT)
			return bad(`A token budget is larger than the context (${CONTEXT}).`);
		if (kind === 'plan' && req.cot === 'off') return bad('No score is written in “off” mode.');
		const spec: JobSpec = { kind, selection: sel, request: req, notes: limit(req, cfg) };
		if (kind === 'generate' && body.abcIds !== undefined && body.abcIds !== null)
			spec.abcIds = ints(body.abcIds, 'abcIds', CONTEXT, VOCAB_SIZE);
		return spec;
	} catch (e) {
		if (e instanceof Invalid) return bad(e.message);
		throw e;
	}
}
