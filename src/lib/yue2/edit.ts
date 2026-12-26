// The studio's two engine operations (docs/STUDIO.md, "Engine operations"; the jobs and results
// are edit-types.ts) on a Session, for every engine: write music tokens, going on from kept ones,
// and paint the sound of tokens, a whole song's or a window's. The stages are the pipeline's own.

import { CODEC_OFFSET, FRAME_RATE, HOP, LATENT_DIM } from './constants';
import type { MusicJob, MusicResult, RenderJob, RenderResult } from './edit-types';
import {
	musicStreams,
	validateMusicJob,
	validateRenderJob,
	windowFrames,
	withoutEmphasis,
	type WindowFrames
} from './edit-request';
import {
	decodeSound,
	guidanceMix,
	musicBudget,
	paintSound,
	readMusic,
	runStage,
	setKernels,
	soundRoom,
	withCleanUp,
	type Emit,
	type Mix,
	type Session
} from './pipeline';
import { buildPromptIds, buildStreams, type Cot } from './prompt';
import type { GenerateRequest } from './request';
import { randomSeed, torchRandn } from './rng';

/**
 * Write music tokens after `job.keep`, or from the start: without it, the tokens generate() writes
 * for the same request and seed. The kept ones end every stream's prompt, as the C++ engine has
 * them for `semantic_keep`: they count in the budget and the floor, while the seeded draw starts at
 * step 0 and the repetition penalty hears the new tokens only.
 */
export async function writeMusic(
	session: Session,
	job: MusicJob,
	emit: Emit,
	signal?: AbortSignal
): Promise<MusicResult> {
	const problem = validateMusicJob(job);
	if (problem) throw new Error(problem);
	return withCleanUp(session, () => writeMusicInner(session, job, emit, signal));
}

async function writeMusicInner(
	session: Session,
	job: MusicJob,
	emit: Emit,
	signal?: AbortSignal
): Promise<MusicResult> {
	const { selection: sel, request: req, keep = [] } = job;
	const b = await session.useEngine(sel.engine, emit);
	await setKernels(b, req, emit);
	const tok = await session.useTokenizer(emit, signal);
	const encode = (t: string) => tok.encode(t);
	const abcIds = req.cot === 'off' ? null : job.abcIds?.length ? job.abcIds : encode(req.abc);
	const prompt = buildPromptIds(encode, req.cot, req.style, req.lyrics, abcIds);

	const room = soundRoom(prompt.length);
	const s = musicBudget(req, room, emit);
	if (keep.length) {
		const full = tooMuchKept(keep.length, req, room);
		if (full) throw new Error(full);
		s.maxTokens -= keep.length;
		s.minTokens = Math.min(Math.max(1, s.minTokens - keep.length), s.maxTokens);
	}

	const needs = musicStreams(job, keep.length + s.maxTokens);
	const { emphasis } = needs;
	const kept = keep.map((c) => c + CODEC_OFFSET);
	const prefixes = [
		...buildStreams(encode, req.cot, req.style, req.lyrics, abcIds, needs),
		...emphasis.map((e) => {
			const { style, lyrics } = withoutEmphasis(req, e)!;
			return buildPromptIds(encode, req.cot, style, lyrics, abcIds);
		})
	].map((p) => [...p, ...kept]);

	await session.useAR(sel, emit, signal);
	const lmSeed = req.lmSeed >= 0 ? req.lmSeed : randomSeed();
	emit({ type: 'stage', stage: 'music', label: 'Writing the musical tokens' });
	const t0 = performance.now();
	const run = await runStage(
		b,
		prefixes,
		editMix(needs, keep.length),
		s,
		lmSeed,
		'semantic',
		(_id, count) => emit({ type: 'progress', stage: 'music', done: count, total: s.maxTokens }),
		signal
	);
	const ms = performance.now() - t0;
	emit({
		type: 'log',
		message: `${run.tokens.length} music tokens (${(run.tokens.length / FRAME_RATE).toFixed(1)} s) after ${keep.length} kept, ${(run.decodeMs / Math.max(1, run.steps)).toFixed(1)} ms/step over ${prefixes.length} stream(s).`
	});
	if (!run.tokens.length) throw new Error('The model wrote no music tokens.');
	// a render reads the tokens afresh, and what runs next may need the room (the splitter)
	await b.kvFree();
	return {
		tokens: [...keep, ...run.tokens.map((c) => c - CODEC_OFFSET)],
		kept: keep.length,
		lmSeed,
		truncated: run.truncated,
		timings: {
			music: {
				ms,
				units: run.tokens.length,
				prefillTokens: run.prefillTokens,
				prefillMs: run.prefillMs
			}
		}
	};
}

/**
 * The refusal of kept tokens that leave fewer than two of the budget; null: there is room. The
 * budget is the least of three limits, so it names each one that must give way, and no other.
 */
function tooMuchKept(kept: number, req: GenerateRequest, room: number): string | null {
	const full = (limit: number) => kept + 2 > limit;
	const start = `There is no room to go on after the first ${kept} music frames`;
	// nothing the person can raise: one window of the sound stage beside the prompt
	if (full(room))
		return `${start}: beside its words and score a song can hold ${room}. Keep less of it.`;
	const asked = Math.floor(req.duration * FRAME_RATE);
	const { maxTokens } = req.semanticSampling;
	const raise = [];
	if (full(asked)) raise.push(`ask for a longer song (now ${asked} frames)`);
	if (full(maxTokens)) raise.push(`raise the maximum of music tokens (now ${maxTokens})`);
	return raise.length ? `${start}: ${raise.join(' and ')}, or keep less of the song.` : null;
}

/**
 * The guidance of the span each new token falls in, then the emphasis. A span is mixed from the
 * streams it needs, as a song of its own would be, though the job may have more for others.
 */
function editMix(
	{ spans, guided, split, emphasis }: ReturnType<typeof musicStreams>,
	kept: number
): Mix {
	const mixes = spans.map((g) => guidanceMix(g.scale, g.lyrics));
	const weights = emphasis.map((e) => Math.fround(e.weight));
	const first = 1 + Number(guided) + Number(split);
	let at = 0;
	return (streams, out, step) => {
		while (at + 1 < spans.length && spans[at + 1].from <= kept + step) at++;
		const span = spans[at];
		const own = 1 + Number(span.guided) + Number(span.split);
		const mixed = mixes[at](streams.slice(0, own), out, step);
		if (!weights.length) return mixed;
		const cond = streams[0];
		if (mixed !== out) out.set(mixed);
		weights.forEach((w, i) => {
			const without = streams[first + i];
			for (let k = 0; k < out.length; k++) out[k] += w * (cond[k] - without[k]);
		});
		return out;
	};
}

/**
 * Paint the sound of `job.tokens`. The whole song: a replay's latents and sound, bit for bit, before
 * the page normalises it. A window: its codes and its margins' read as a short song, from the
 * same stretch of the whole song's noise, the margins held to `known` where given.
 */
export async function renderSound(
	session: Session,
	job: RenderJob,
	emit: Emit,
	signal?: AbortSignal
): Promise<RenderResult> {
	const problem = validateRenderJob(job);
	if (problem) throw new Error(problem);
	return withCleanUp(session, () => renderSoundInner(session, job, emit, signal));
}

async function renderSoundInner(
	session: Session,
	job: RenderJob,
	emit: Emit,
	signal?: AbortSignal
): Promise<RenderResult> {
	const { selection: sel, request: req, tokens, window } = job;
	const f = windowFrames(window, tokens.length);
	const b = await session.useEngine(sel.engine, emit);
	await setKernels(b, req, emit);
	const tok = await session.useTokenizer(emit, signal);
	const encode = (t: string) => tok.encode(t);
	// as a replay: tokens without a score were made without one
	const cot: Cot = req.abc.trim() ? req.cot : 'off';
	const abcIds = cot === 'off' ? null : job.abcIds?.length ? job.abcIds : encode(req.abc);
	const prompt = buildPromptIds(encode, cot, req.style, req.lyrics, abcIds);
	const T = f.hi - f.lo;
	const room = soundRoom(prompt.length);
	if (T > room)
		throw new Error(
			window
				? `The window and its margins hold ${T} frames, and one window of the sound stage ${room}: paint less at a time.`
				: `The song holds ${T} frames, and one window of the sound stage ${room}: paint it a stretch at a time.`
		);

	await session.useAR(sel, emit, signal);
	const t0 = performance.now();
	const codes = tokens.slice(f.lo, f.hi).map((c) => c + CODEC_OFFSET);
	const arLen = await readMusic(b, prompt, codes, emit, false);
	const ms = performance.now() - t0;
	const reading = { ms, prefillTokens: arLen, prefillMs: ms };

	const seed = req.seed >= 0 ? req.seed : randomSeed();
	// the noise of a frame depends on the seed and the frame alone, not on the song's length
	const x = torchRandn(seed, f.hi * LATENT_DIM).slice(f.lo * LATENT_DIM);
	const margins = window?.known ? heldMargins(f, x, window.known) : [];
	const sound = await paintSound(session, sel, req, x, arLen, emit, signal, (v) => {
		for (const m of margins) v.set(m.velocity, m.at);
	});
	// what the solver's rounding left of them
	for (const m of margins) x.set(m.known, m.at);

	const part = (from: number, to: number) =>
		x.slice((from - f.lo) * LATENT_DIM, (to - f.lo) * LATENT_DIM);
	const { audio, timing } = await decodeSound(
		session,
		sel,
		part(f.decodeFrom, f.decodeTo),
		emit,
		signal
	);
	return {
		audio: cutAudio(audio, f),
		audioFrom: f.audioFrom,
		audioFrames: f.audioTo - f.audioFrom,
		latents: part(f.from, f.to),
		seed,
		timings: { music: reading, sound, decode: timing }
	};
}

interface Margin {
	/** Where its values begin in the window's latents. */
	at: number;
	known: Float32Array;
	/** noise - known: the straight path from the one to the other, the same at every time. */
	velocity: Float32Array;
}

/** The margins whose latents are known, each with the velocity that takes its noise there. */
function heldMargins(f: WindowFrames, noise: Float32Array, known: Float32Array): Margin[] {
	const sides = [
		[f.lo, f.from],
		[f.to, f.hi]
	];
	return sides
		.filter(([from, to]) => to > from)
		.map(([from, to]) => {
			const at = (from - f.lo) * LATENT_DIM;
			const held = known.slice(at, (to - f.lo) * LATENT_DIM);
			return { at, known: held, velocity: held.map((k, i) => noise[at + i] - k) };
		});
}

/** The planar sound of frames [audioFrom, audioTo) out of the decoded ones'. */
function cutAudio(audio: Float32Array, f: WindowFrames): Float32Array {
	const all = (f.decodeTo - f.decodeFrom) * HOP;
	const at = (f.audioFrom - f.decodeFrom) * HOP;
	const n = (f.audioTo - f.audioFrom) * HOP;
	if (n === all) return audio;
	const out = new Float32Array(2 * n);
	out.set(audio.subarray(at, at + n), 0);
	out.set(audio.subarray(all + at, all + at + n), n);
	return out;
}
