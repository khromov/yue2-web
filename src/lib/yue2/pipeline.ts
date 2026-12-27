// The generation pipeline shared by every engine: port of yue2.cpp src/generate.h and
// src/pipeline.h (single song, single variation), with Ruach Studio's dual guidance, KV cache
// sized to the song, one sound window per song, score guard and replay.
//
// Stages: tokenizer → AR (score, then music tokens) → NAR (flow matching) → VAE.

import type {
	BackendId,
	DecoderId,
	KernelReport,
	ModelFamily,
	ProgressFn,
	YuE2Backend
} from './backend';
import {
	CODEC_OFFSET,
	CODEC_SIZE,
	CONTEXT,
	FRAME_RATE,
	LATENT_DIM,
	MUSIC_END,
	PHASES
} from './constants';
import type { Phase } from './constants';
import { EACH_MOST, Guesser } from './guess';
import { buildPromptIds, buildStreams, resolveGuidance, type Cot } from './prompt';
import type { GenerateRequest } from './request';
import { randomSeed, torchRandn } from './rng';
import { distribution, draw, mixGuidance, type SamplingParams } from './sampling';
import { evaluations, networkTime, solve } from './solver';
import { StreamDecoder, Tokenizer } from './tokenizer';
import { TOKENIZER, hfUrl } from './models';
import { openSource } from './storage';

export type Stage =
	| 'engine'
	| 'tokenizer'
	| 'load-ar'
	| 'score'
	| 'music'
	| 'load-nar'
	| 'sound'
	| 'load-vae'
	| 'decode';

/** Why a server's own engine doesn't do on its GPU, and what does the work. */
export interface EngineFallback {
	/** Its shaders don't give the numbers they should there, or the GPU lacks what they need. */
	why: 'self-test' | 'gpu';
	/** What was found, in English. */
	detail: string;
	/** The C++ engine; or, where that isn't installed, its own with plainer shaders for what failed. */
	engine: 'cpp' | 'own';
}

export type PipelineEvent =
	| { type: 'stage'; stage: Stage; label: string }
	| { type: 'load'; stage: Stage; label: string; loaded: number; total: number }
	| { type: 'progress'; stage: Stage; done: number; total: number }
	| { type: 'score'; text: string }
	/** The GPU kernels this run gets (engines that have a choice of them). */
	| { type: 'kernels'; kernels: KernelReport }
	/** Another engine than the server's own makes this one (a server with the Blood engine). */
	| { type: 'fallback'; fallback: EngineFallback }
	/** How far a server is with taking a sound apart: bytes of its file, or windows of the sound. */
	| { type: 'split'; stage: 'download' | 'load' | 'split'; done: number; total: number }
	| { type: 'log'; message: string };

export interface Selection {
	engine: BackendId;
	model: ModelFamily;
	weights: string;
	decoder: DecoderId;
}

export interface StageTiming {
	/** Wall time of the stage in ms. */
	ms: number;
	/** Units processed (tokens, ODE evaluations, frames). */
	units?: number;
	/** Prefill tokens and time, AR stages only. */
	prefillTokens?: number;
	prefillMs?: number;
}

export interface PlanResult {
	score: string;
	abcIds: number[];
	lmSeed: number;
	truncated: boolean;
	attempts: number;
	timings: Partial<Record<Stage, StageTiming>>;
}

export interface GenerateResult {
	score: string;
	abcIds: number[];
	/** Music tokens as codec values (0..32767). */
	tokens: number[];
	/** Acoustic latents [T, 64], time-major. */
	latents: Float32Array;
	/** Planar stereo, 48 kHz: [left..., right...]. */
	audio: Float32Array;
	frames: number;
	lmSeed: number;
	seed: number;
	truncated: boolean;
	timings: Partial<Record<Stage, StageTiming>>;
}

export type Emit = (e: PipelineEvent) => void;

const roundUp = (n: number, m: number) => Math.ceil(n / m) * m;
const sameIds = (a: number[], b: number[]) =>
	a.length === b.length && a.every((v, i) => v === b[i]);

/** Fast mode as the request has it, and the kernels the engine then runs. */
export async function setKernels(b: YuE2Backend, req: GenerateRequest, emit: Emit) {
	await b.setFastMode?.(req.fast !== false);
	const kernels = b.kernels?.();
	if (kernels) emit({ type: 'kernels', kernels });
}

/** The score guard: a plan with no key or no meter, or no music line, is broken. */
export function scoreProblem(abc: string): string | null {
	if (!/^\s*K:/m.test(abc)) return 'the score has no key (K:)';
	if (!/^\s*M:/m.test(abc)) return 'the score has no meter (M:)';
	const body = abc.split('\n').filter((l) => l.trim() && !/^\s*[A-Za-z]:/.test(l) && !/^%/.test(l));
	if (body.length === 0) return 'the score has no music';
	return null;
}

/** Seed of the k-th re-plan of a broken score (k ≥ 1). */
export function replanSeed(lmSeed: number, k: number): number {
	return (lmSeed + 1000003 * k) % 2147483648;
}

/**
 * Holds the engine, the tokenizer and what is resident on the GPU between requests. Lives in the
 * engine worker.
 */
export class Session {
	backend: YuE2Backend | null = null;
	engine: BackendId | null = null;
	tokenizer: Tokenizer | null = null;
	private resident = { ar: '', nar: '', vae: '' };
	/** Paced mode as asked (?paced=1 or 0), null: the engine's choice for the device. */
	private pacing: boolean | null = null;
	/** The page's word that the device is a phone or tablet (an iPad names itself a Mac). */
	private mobile = false;

	setPacing(pref: boolean | null, mobile = false) {
		this.pacing = pref;
		this.mobile = mobile;
		this.backend?.setPacing?.(pref, mobile);
	}

	constructor(private createBackend: (id: BackendId) => Promise<YuE2Backend>) {}

	async useEngine(id: BackendId, emit: Emit): Promise<YuE2Backend> {
		if (this.backend?.lost) {
			// A lost device never comes back: start over with a fresh backend
			emit({ type: 'log', message: 'The GPU device was lost; restarting the engine.' });
			await this.dispose();
		}
		if (this.backend && this.engine === id) return this.backend;
		if (this.backend) await this.dispose();
		emit({ type: 'stage', stage: 'engine', label: 'Starting the engine' });
		const backend = await this.createBackend(id);
		const info = await backend.init();
		const paced = backend.setPacing?.(this.pacing, this.mobile) ?? false;
		emit({ type: 'log', message: `GPU: ${info.adapter}${paced ? ' (paced)' : ''}` });
		this.backend = backend;
		this.engine = id;
		return backend;
	}

	async useTokenizer(emit: Emit, signal?: AbortSignal): Promise<Tokenizer> {
		if (this.tokenizer) return this.tokenizer;
		emit({ type: 'stage', stage: 'tokenizer', label: 'Loading the tokenizer' });
		const src = await openSource(hfUrl(TOKENIZER), {
			size: TOKENIZER.size,
			signal,
			onProgress: (loaded, total) =>
				emit({ type: 'load', stage: 'tokenizer', label: 'qwen.tiktoken', loaded, total })
		});
		const text = new TextDecoder().decode(await src.read(0, src.size));
		this.tokenizer = new Tokenizer(text);
		return this.tokenizer;
	}

	private progress(stage: Stage, emit: Emit): ProgressFn {
		return (p) => emit({ type: 'load', stage, ...p });
	}

	async useAR(sel: Selection, emit: Emit, signal?: AbortSignal) {
		const b = this.backend!;
		const key = `${sel.model}/${sel.weights}`;
		if (this.resident.ar === key) return;
		await this.release(['nar', 'vae', 'ar']);
		emit({ type: 'stage', stage: 'load-ar', label: 'Loading the music tower' });
		await b.loadAR(sel.model, sel.weights, this.progress('load-ar', emit), signal);
		this.resident.ar = key;
	}

	async useNAR(sel: Selection, emit: Emit, signal?: AbortSignal) {
		const b = this.backend!;
		const key = `${sel.model}/${sel.weights}`;
		if (this.resident.nar === key) return;
		await this.release(['ar', 'vae', 'nar']);
		emit({ type: 'stage', stage: 'load-nar', label: 'Loading the sound tower' });
		await b.loadNAR(sel.model, sel.weights, this.progress('load-nar', emit), signal);
		this.resident.nar = key;
	}

	async useVAE(sel: Selection, emit: Emit, signal?: AbortSignal) {
		const b = this.backend!;
		if (this.resident.vae === sel.decoder) return;
		await this.release(['ar', 'nar', 'vae']);
		emit({ type: 'stage', stage: 'load-vae', label: 'Loading the decoder' });
		await b.loadVAE(sel.decoder, this.progress('load-vae', emit), signal);
		this.resident.vae = sel.decoder;
	}

	async release(which: ('ar' | 'nar' | 'vae')[]) {
		const b = this.backend;
		if (!b) return;
		for (const w of which) {
			if (!this.resident[w]) continue;
			if (w === 'ar') await b.unloadAR();
			if (w === 'nar') await b.unloadNAR();
			if (w === 'vae') await b.unloadVAE();
			this.resident[w] = '';
		}
	}

	async dispose() {
		const b = this.backend;
		this.backend = null;
		this.engine = null;
		this.resident = { ar: '', nar: '', vae: '' };
		await b?.dispose().catch((e) => console.warn('Engine dispose failed:', e));
	}

	/** After a failed or cancelled run: free the KV cache (towers stay resident for the next run). */
	async cleanUpAfterFailure() {
		const b = this.backend;
		if (!b || b.lost) return;
		await b.kvFree().catch((e) => console.warn('Freeing the KV cache failed:', e));
	}
}

/**
 * The logits a step draws from, made of its streams' (`streams`, in the prefixes' order). `out` is
 * room for them; one stream alone is sampled in place.
 */
export type Mix = (streams: Float32Array[], out: Float32Array, step: number) => Float32Array;

/** The guidance of a whole stage: [conditional, unconditional?, lyricless?]. */
export function guidanceMix(cfgScale: number, cfgLyrics: number): Mix {
	return ([cond, uncond, styled], out) => {
		if (!uncond) return cond;
		mixGuidance(out, cond, uncond, styled ?? null, cfgScale, cfgLyrics);
		return out;
	};
}

interface TokenRun {
	tokens: number[];
	truncated: boolean;
	prefillTokens: number;
	prefillMs: number;
	decodeMs: number;
	steps: number;
}

/**
 * The tokens runStage's loop writes in one stream, with fewer forwards (fast mode's score stage;
 * the Blood port's write_ahead): each forward reads the last token and a guess at those after it
 * (guess.ts), and gives the logits of every one of them (arForwardEach). The tokens are drawn
 * one by one all the same, each by the sampler call runStage's loop makes for it: its own row's
 * logits, the same step, seed and history. As long as the guess is right those logits are there
 * already; where it goes wrong, the rows after the last right token are trimmed away.
 *
 * `logits` holds EACH_MOST rows, the first the prompt's. Set 0 ends as it would have: the prompt,
 * the tokens and the end token. No guess goes past the token budget, so the cache never holds
 * more rows than runStage sized it for. Gives how the stage ended and the forwards it made.
 */
async function writeAhead(
	b: YuE2Backend,
	logits: Float32Array,
	s: SamplingParams,
	seed: number,
	phase: Phase,
	tokens: number[],
	onToken: (id: number, count: number) => void,
	signal?: AbortSignal
): Promise<{ truncated: boolean; forwards: number }> {
	const { row0, rows, end } = PHASES[phase];
	// runStage's loop stops at the first count that reaches the budget
	const budget = Math.ceil(s.maxTokens);
	const start = b.kvLength(0);
	const guesser = new Guesser();
	// what the last forward read: the last token, then the guess (the prompt's read no guess)
	const ahead = new Int32Array(EACH_MOST);
	let guessed = 0;
	// views made once (the loop allocates nothing): the first n tokens of `ahead`, a row of logits
	const reads = Array.from({ length: EACH_MOST + 1 }, (_, n) => ahead.subarray(0, n));
	const row = Array.from({ length: EACH_MOST }, (_, i) =>
		logits.subarray(i * rows, (i + 1) * rows)
	);
	// tokens the cache holds, wrong guesses left out
	let fed = 0;
	let forwards = 0;
	for (;;) {
		// the guesses the sampler draws too, from the first on
		let right = 0;
		let ended = false;
		for (;;) {
			signal?.throwIfAborted();
			const step = tokens.length;
			const token = draw(distribution(row[right], s, tokens, step, phase), seed, step);
			if (token === end) {
				ended = true;
				break;
			}
			tokens.push(token);
			onToken(token, tokens.length);
			if (right === guessed || ahead[right + 1] !== token) break;
			right++;
		}
		fed += right;
		if (right < guessed) b.kvTrim(0, start + fed);
		if (ended || tokens.length >= budget) {
			// the sealing forward: the last token, if no guess has read it, and the end token;
			// nobody reads its logits (rows = 0, backend.ts)
			signal?.throwIfAborted();
			const seal = tokens.length > fed ? Int32Array.of(tokens[fed], end) : Int32Array.of(end);
			await b.arForwardEach!(0, seal, row0, 0);
			signal?.throwIfAborted();
			return { truncated: !ended, forwards: forwards + 1 };
		}
		guesser.learn(guessed, right, right + 1);
		// no guess goes past the budget: the token after it is the last there can be
		guessed = guesser.guess(tokens, ahead, Math.min(EACH_MOST - 1, budget - tokens.length - 1), 1);
		ahead[0] = tokens[fed];
		const out = await b.arForwardEach!(0, reads[guessed + 1], row0, rows);
		// a row short would leave the logits of an earlier forward to be drawn from
		if (out.length !== (guessed + 1) * rows)
			throw new Error(`arForwardEach gave ${out.length} logits for ${guessed + 1} tokens.`);
		logits.set(out);
		forwards++;
		fed++;
	}
}

/**
 * One AR stage over its guidance streams decoded in lockstep (yue2_generate, B = 1): one for each
 * of `prefixes`, the conditional one first, and `mix` makes the sampler's logits of theirs. A
 * song has 1 to 3 (guidanceMix), the studio's emphasis adds more (edit.ts). Set 0 ends holding its
 * whole sequence, end token included, which is what the NAR reads; the other sets end without
 * the end token. The draw's step and the repetition penalty's history start with the stage: what a
 * prefix holds counts for neither.
 * `guess`: a single stream may read guessed tokens ahead where the engine can (writeAhead).
 */
export async function runStage(
	b: YuE2Backend,
	prefixes: number[][],
	mix: Mix,
	s: SamplingParams,
	seed: number,
	phase: Phase,
	onToken: (id: number, count: number) => void,
	signal?: AbortSignal,
	guess = false
): Promise<TokenRun> {
	const N = prefixes.length;
	const { row0, rows, end } = PHASES[phase];
	const longest = Math.max(...prefixes.map((p) => p.length));
	if (longest + s.maxTokens + 1 > CONTEXT) {
		throw new Error(
			`The prompt (${longest} tokens) plus the budget (${s.maxTokens}) exceeds the context of ${CONTEXT}.`
		);
	}
	await b.kvConfigure(N, Math.min(CONTEXT, roundUp(longest + s.maxTokens + 1, 256)));

	// guessed tokens: one stream, and an engine that gives the logits of every token of a forward
	const each = guess && N === 1 && !!b.arForwardEach && b.guesses !== false;
	const logits = new Float32Array((each ? EACH_MOST : N) * rows);
	const t0 = performance.now();
	let prefillTokens = 0;
	for (let i = 0; i < N; i++) {
		signal?.throwIfAborted();
		const j = prefixes.findIndex((p, k) => k < i && sameIds(p, prefixes[i]));
		if (j >= 0) {
			await b.kvCopy(j, i);
			logits.copyWithin(i * rows, j * rows, (j + 1) * rows);
			continue;
		}
		b.kvTrim(i, 0);
		logits.set(await b.arForward(i, Int32Array.from(prefixes[i]), row0, rows), i * rows);
		prefillTokens += prefixes[i].length;
	}
	const prefillMs = performance.now() - t0;

	if (each) {
		const tokens: number[] = [];
		const t1 = performance.now();
		const { truncated, forwards } = await writeAhead(
			b,
			logits,
			s,
			seed,
			phase,
			tokens,
			onToken,
			signal
		);
		return {
			tokens,
			truncated,
			prefillTokens,
			prefillMs,
			decodeMs: performance.now() - t1,
			steps: forwards
		};
	}

	const streams = prefixes.map((_, i) => logits.subarray(i * rows, (i + 1) * rows));
	// one stream samples its logits in place: no room for a mix
	const mixed = N >= 2 ? new Float32Array(rows) : streams[0];
	const sets = Int32Array.from({ length: N }, (_, i) => i);
	const batch = new Int32Array(N);
	const endOnly = Int32Array.of(end);
	const set0 = Int32Array.of(0);
	const tokens: number[] = [];
	let truncated = true;
	let owed = -1; // forwards still owed once the stage stops drawing; 0 = sealed
	const t1 = performance.now();
	let step = 0;
	for (; ; step++) {
		signal?.throwIfAborted();
		let token = end;
		if (owed < 0) {
			token = draw(distribution(mix(streams, mixed, step), s, tokens, step, phase), seed, step);
			if (token === end) {
				truncated = false;
				owed = 1;
			} else {
				tokens.push(token);
				onToken(token, tokens.length);
				if (tokens.length >= s.maxTokens) owed = 2;
			}
		}
		if (owed === 0) break;
		batch.fill(token);
		// a sealing forward's logits are never read: ask for none (rows = 0, backend.ts); the end
		// token goes to set 0 alone, the only set read after the stage (the NAR reads it)
		if (owed === 1) await b.arForwardBatch(endOnly, set0, row0, 0);
		else if (owed > 0) await b.arForwardBatch(batch, sets, row0, 0);
		else logits.set(await b.arForwardBatch(batch, sets, row0, rows));
		if (owed > 0) owed--;
	}
	return {
		tokens,
		truncated,
		prefillTokens,
		prefillMs,
		decodeMs: performance.now() - t1,
		steps: step
	};
}

/**
 * Stage 1: the model writes the ABC score. AR must be resident. In fast mode its tokens are
 * guessed and checked (writeAhead); exact mode makes one forward per token, as yue2.cpp does.
 */
async function planOnce(
	b: YuE2Backend,
	tok: Tokenizer,
	req: GenerateRequest,
	lmSeed: number,
	emit: Emit,
	signal?: AbortSignal
) {
	const open = buildPromptIds((t) => tok.encode(t), req.cot, req.style, req.lyrics, null);
	const stream = new StreamDecoder(tok);
	let text = '';
	let lastEmit = 0;
	const s = req.abcSampling;
	const run = await runStage(
		b,
		[open],
		guidanceMix(1, 1),
		s,
		lmSeed,
		'abc',
		(id, count) => {
			text += stream.push(id);
			emit({ type: 'progress', stage: 'score', done: count, total: s.maxTokens });
			const now = performance.now();
			if (now - lastEmit > 100) {
				lastEmit = now;
				emit({ type: 'score', text });
			}
		},
		signal,
		req.fast !== false
	);
	text += stream.flush();
	emit({ type: 'score', text });
	return { run, text };
}

/** Run `fn`; on any failure or cancellation free the KV cache before rethrowing. */
export async function withCleanUp<T>(session: Session, fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (e) {
		await session.cleanUpAfterFailure();
		throw e;
	}
}

export function planScore(
	session: Session,
	sel: Selection,
	req: GenerateRequest,
	emit: Emit,
	signal?: AbortSignal
): Promise<PlanResult> {
	return withCleanUp(session, () => planScoreInner(session, sel, req, emit, signal));
}

async function planScoreInner(
	session: Session,
	sel: Selection,
	req: GenerateRequest,
	emit: Emit,
	signal?: AbortSignal
): Promise<PlanResult> {
	if (req.cot === 'off') throw new Error('No score is written in “off” mode.');
	const b = await session.useEngine(sel.engine, emit);
	await setKernels(b, req, emit);
	const tok = await session.useTokenizer(emit, signal);
	await session.useAR(sel, emit, signal);
	const baseSeed = req.lmSeed >= 0 ? req.lmSeed : randomSeed();
	const timings: PlanResult['timings'] = {};
	const retries = req.scoreGuard ? Math.max(0, Math.min(8, req.planRetries)) : 0;
	for (let attempt = 0; ; attempt++) {
		const seed = attempt === 0 ? baseSeed : replanSeed(baseSeed, attempt);
		emit({
			type: 'stage',
			stage: 'score',
			label: attempt === 0 ? 'Writing the score' : `Writing the score again (try ${attempt + 1})`
		});
		const t0 = performance.now();
		const { run, text } = await planOnce(b, tok, req, seed, emit, signal);
		timings.score = {
			ms: performance.now() - t0,
			units: run.tokens.length,
			prefillTokens: run.prefillTokens,
			prefillMs: run.prefillMs
		};
		const problem = req.scoreGuard ? scoreProblem(text) : null;
		if (!problem) {
			return {
				score: text,
				abcIds: run.tokens,
				lmSeed: baseSeed,
				truncated: run.truncated,
				attempts: attempt + 1,
				timings
			};
		}
		emit({ type: 'log', message: `Score guard: ${problem}.` });
		if (attempt >= retries) throw new Error(`The score guard stopped the run: ${problem}.`);
	}
}

/** The most music frames one window of the sound stage holds beside a prompt of `prompt` ids. */
export function soundRoom(prompt: number): number {
	// the prompt, the codes and their latent frames, with the frames' start and end and MUSIC_END
	const room = Math.floor((CONTEXT - prompt - 3) / 2);
	if (room < 1) throw new Error('The prompt leaves no room for music in the context.');
	return room;
}

/** The music tokens' sampling with its budget: the length asked, at most `room` frames. */
export function musicBudget(req: GenerateRequest, room: number, emit: Emit): SamplingParams {
	const s: SamplingParams = { ...req.semanticSampling };
	const budget = Math.floor(req.duration * FRAME_RATE);
	if (budget > 0 && budget < s.maxTokens) s.maxTokens = budget;
	if (s.maxTokens > room) {
		emit({
			type: 'log',
			message: `Music budget held to ${room} frames (${(room / FRAME_RATE).toFixed(0)} s): one window of the sound stage.`
		});
		s.maxTokens = room;
	}
	s.minTokens = Math.min(s.minTokens, s.maxTokens);
	return s;
}

/**
 * Leave the cache as the sound tower reads it, set 0 alone holding prompt + codes + MUSIC_END, and
 * give that length. The AR must be resident. `reuse`: set 0 may hold it from the music stage.
 */
export async function readMusic(
	b: YuE2Backend,
	prompt: number[],
	codes: number[],
	emit: Emit,
	reuse: boolean
): Promise<number> {
	const arLen = prompt.length + codes.length + 1;
	await b.kvConfigure(1, Math.min(CONTEXT, roundUp(arLen, 256)));
	if (!reuse || b.kvLength(0) !== arLen) {
		const sequence = Int32Array.from([...prompt, ...codes, MUSIC_END]);
		b.kvTrim(0, 0);
		emit({ type: 'stage', stage: 'music', label: 'Reading the musical tokens' });
		await b.arForward(0, sequence, PHASES.semantic.row0, PHASES.semantic.rows);
	}
	return arLen;
}

/**
 * Sound: flow matching from noise, one velocity evaluation per network call. `x` [T, 64] is the
 * noise and becomes the latents. `hold` may change a velocity before the solver has it (the
 * studio keeps known frames on their course).
 */
export async function paintSound(
	session: Session,
	sel: Selection,
	req: GenerateRequest,
	x: Float32Array,
	arLen: number,
	emit: Emit,
	signal?: AbortSignal,
	hold?: (v: Float32Array) => void
): Promise<StageTiming> {
	const b = session.backend!;
	const T = x.length / LATENT_DIM;
	signal?.throwIfAborted();
	await session.useNAR(sel, emit, signal);
	emit({ type: 'stage', stage: 'sound', label: 'Painting the sound' });
	const total = evaluations(req.solver, req.steps);
	let evals = 0;
	const t0 = performance.now();
	await solve(
		x,
		req.steps,
		req.solver,
		async (state, t) => {
			const v = await b.narVelocity(state, T, arLen, 0, networkTime(t));
			hold?.(v);
			emit({ type: 'progress', stage: 'sound', done: ++evals, total });
			return v;
		},
		undefined,
		signal
	);
	const timing = { ms: performance.now() - t0, units: evals };
	signal?.throwIfAborted();
	return timing;
}

/** The decoder: latents [T, 64] to planar stereo. The sound tower and the cache make room for it. */
export async function decodeSound(
	session: Session,
	sel: Selection,
	latents: Float32Array,
	emit: Emit,
	signal?: AbortSignal
): Promise<{ audio: Float32Array; timing: StageTiming }> {
	const b = session.backend!;
	const T = latents.length / LATENT_DIM;
	await session.release(['nar']);
	await b.kvFree();
	await session.useVAE(sel, emit, signal);
	emit({ type: 'stage', stage: 'decode', label: 'Decoding the audio' });
	const t0 = performance.now();
	const audio = await b.vaeDecode(
		latents,
		T,
		(done, all) => emit({ type: 'progress', stage: 'decode', done, total: all }),
		signal
	);
	signal?.throwIfAborted();
	return { audio, timing: { ms: performance.now() - t0, units: T } };
}

export interface GenerateOptions {
	/** Ids of a score planned earlier whose text is req.abc (avoids a decode/encode round trip). */
	abcIds?: number[];
	/** Free every GPU buffer at the end (default: keep the decoder resident). */
	releaseAfter?: boolean;
}

export function generate(
	session: Session,
	sel: Selection,
	req: GenerateRequest,
	emit: Emit,
	signal?: AbortSignal,
	opts: GenerateOptions = {}
): Promise<GenerateResult> {
	return withCleanUp(session, () => generateInner(session, sel, req, emit, signal, opts));
}

async function generateInner(
	session: Session,
	sel: Selection,
	req: GenerateRequest,
	emit: Emit,
	signal: AbortSignal | undefined,
	opts: GenerateOptions
): Promise<GenerateResult> {
	const b = await session.useEngine(sel.engine, emit);
	await setKernels(b, req, emit);
	const tok = await session.useTokenizer(emit, signal);
	const encode = (t: string) => tok.encode(t);
	const timings: GenerateResult['timings'] = {};
	let lmSeed = req.lmSeed >= 0 ? req.lmSeed : randomSeed();
	const seed = req.seed >= 0 ? req.seed : randomSeed();
	const replay = !!req.semanticTokens?.length;

	// The score: supplied, planned now, or absent
	let cot: Cot = req.cot;
	if (replay && !req.abc.trim()) cot = 'off';
	let score = '';
	let abcIds: number[] = [];
	let truncated = false;
	if (cot !== 'off') {
		if (req.abc.trim()) {
			score = req.abc;
			// none are the text's own: a server with an older engine can't tell them
			abcIds = opts.abcIds?.length ? opts.abcIds : encode(req.abc);
		} else {
			const plan = await planScoreInner(session, sel, { ...req, lmSeed }, emit, signal);
			score = plan.score;
			abcIds = plan.abcIds;
			lmSeed = plan.lmSeed;
			truncated = plan.truncated;
			Object.assign(timings, plan.timings);
		}
	}
	const prompt = buildPromptIds(encode, cot, req.style, req.lyrics, cot === 'off' ? null : abcIds);
	const window = soundRoom(prompt.length);

	let codes: number[];
	await session.useAR(sel, emit, signal);
	if (replay) {
		const given = req.semanticTokens!;
		if (given.some((c) => !Number.isInteger(c) || c < 0 || c >= CODEC_SIZE)) {
			throw new Error('The music tokens to replay are not valid codec values (0–32767).');
		}
		if (given.length > window) {
			emit({
				type: 'log',
				message: `The replay holds ${given.length} frames; one window of the sound stage holds ${window}, so the end is cut.`
			});
			truncated = true;
		}
		codes = given.slice(0, window).map((c) => c + CODEC_OFFSET);
	} else {
		const s = musicBudget(req, window, emit);
		const g = resolveGuidance(cot, req.cfgScale, req.cfgLyrics);
		const ids = cot === 'off' ? null : abcIds;
		const prefixes = buildStreams(encode, cot, req.style, req.lyrics, ids, g);
		emit({ type: 'stage', stage: 'music', label: 'Writing the musical tokens' });
		const t0 = performance.now();
		const run = await runStage(
			b,
			prefixes,
			guidanceMix(g.scale, g.lyrics),
			s,
			lmSeed,
			'semantic',
			(_id, count) => emit({ type: 'progress', stage: 'music', done: count, total: s.maxTokens }),
			signal
		);
		timings.music = {
			ms: performance.now() - t0,
			units: run.tokens.length,
			prefillTokens: run.prefillTokens,
			prefillMs: run.prefillMs
		};
		codes = run.tokens;
		truncated ||= run.truncated;
		emit({
			type: 'log',
			message: `${codes.length} music tokens (${(codes.length / FRAME_RATE).toFixed(1)} s), ${(run.decodeMs / Math.max(1, run.steps)).toFixed(1)} ms/step over ${prefixes.length} stream(s).`
		});
	}
	const T = codes.length;
	if (T < 1) throw new Error('The model wrote no music tokens.');

	// The NAR reads set 0, which the music stage left complete; a replay reads it all again
	const arLen = await readMusic(b, prompt, codes, emit, !replay);
	const latents = torchRandn(seed, T * LATENT_DIM);
	timings.sound = await paintSound(session, sel, req, latents, arLen, emit, signal);
	const { audio, timing } = await decodeSound(session, sel, latents, emit, signal);
	timings.decode = timing;
	if (opts.releaseAfter) await session.release(['vae']);

	return {
		score,
		abcIds,
		tokens: codes.map((c) => c - CODEC_OFFSET),
		latents,
		audio,
		frames: T,
		lmSeed,
		seed,
		truncated,
		timings
	};
}
