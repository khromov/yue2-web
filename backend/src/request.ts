// A job as POSTed, checked field by field: the body is untrusted. Only known fields are copied,
// each of the type it must have, then the app's own validateRequest() and this server's limits.

import { descriptor as mockEngine } from '../../src/lib/engines/mock/descriptor';
import type { ApiError, JobKind } from '../../src/lib/remote/protocol';
import type { DecoderId, ModelFamily } from '../../src/lib/yue2/backend';
import { CONTEXT, VOCAB_SIZE } from '../../src/lib/yue2/constants';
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
	if (s.engine === 'mock') {
		if (!cfg.allowMock) return no('This server doesn’t run the mock engine.');
		const ok =
			mockEngine.models[s.model]?.some((w) => w.id === s.weights) &&
			mockEngine.decoders.some((d) => d.id === s.decoder);
		return ok ? s : no('Not a mock engine selection.');
	}
	if (s.engine !== 'webgpu-gguf') return no(`This server runs only the WebGPU · GGUF engine.`);
	const weights = cfg.models[s.model];
	if (!weights) return no(`This server doesn’t run the model “${s.model}”.`);
	if (!weights.includes(s.weights))
		return no(`This server runs ${s.model} with ${weights.join(' or ')} only.`);
	if (!cfg.decoders.includes(s.decoder))
		return no(`This server runs the decoder ${cfg.decoders.join(' or ')} only.`);
	return s;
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
		if (req.duration > cfg.maxDuration)
			return bad(`This server makes songs of up to ${cfg.maxDuration} seconds.`);
		if (req.steps > cfg.maxSteps) return bad(`This server runs up to ${cfg.maxSteps} steps.`);
		if (req.abcSampling.maxTokens > CONTEXT || req.semanticSampling.maxTokens > CONTEXT)
			return bad(`A token budget is larger than the context (${CONTEXT}).`);
		if (kind === 'plan' && req.cot === 'off') return bad('No score is written in “off” mode.');
		const spec: JobSpec = { kind, selection: sel, request: req };
		if (kind === 'generate' && body.abcIds !== undefined && body.abcIds !== null)
			spec.abcIds = ints(body.abcIds, 'abcIds', CONTEXT, VOCAB_SIZE);
		return spec;
	} catch (e) {
		if (e instanceof Invalid) return bad(e.message);
		throw e;
	}
}
