// The studio's jobs (edit-types.ts) before they run: what is wrong with one, which frames a window
// takes, and a prompt without one of its tags or lines. Nothing here needs an engine, so a server
// can check a job with it too.

import { CODEC_SIZE, EOD, FRAME_RATE, LATENT_DIM } from './constants';
import {
	WINDOW_MARGIN,
	type Emphasis,
	type GuidanceSpan,
	type MusicJob,
	type RenderJob,
	type RenderWindow
} from './edit-types';
import { resolveGuidance, type Guidance } from './prompt';
import { validateRequest, type GenerateRequest } from './request';

/**
 * The most guidance streams a music job may have: the KV sets the WebGPU engine decodes in one
 * step (its matrix-vector kernels take 8 rows). Up to three are the guidance's own.
 */
export const MAX_STREAMS = 8;

/** Latent frames the decoders hear on each side of a sample (the RS x3 ones: a halo of 60). */
export const DECODER_REACH = 60;

/** The sound returned beyond a window on each side, for the crossfades: 1 s. */
export const WINDOW_EXTRA = FRAME_RATE;

// ------------------------------------------------------------------------------------ windows

/** The frames of a window's work, each range one past its last. */
export interface WindowFrames {
	/** Wanted: their latents come back. */
	from: number;
	to: number;
	/** Read and painted: with the margins, cut at the song's ends. */
	lo: number;
	hi: number;
	/** Their sound comes back. */
	audioFrom: number;
	audioTo: number;
	/** Given to the decoder: the sound's and what it hears around them, of those painted. */
	decodeFrom: number;
	decodeTo: number;
}

/**
 * What a window of a song of `frames` frames takes; no window: the whole song. `known` latents of a
 * window are those of frames [lo, hi).
 */
export function windowFrames(
	window: Pick<RenderWindow, 'from' | 'to' | 'margin'> | undefined,
	frames: number
): WindowFrames {
	const { from, to, margin = WINDOW_MARGIN } = window ?? { from: 0, to: frames, margin: 0 };
	const lo = Math.max(0, from - margin);
	const hi = Math.min(frames, to + margin);
	const audioFrom = Math.max(lo, from - WINDOW_EXTRA);
	const audioTo = Math.min(hi, to + WINDOW_EXTRA);
	return {
		from,
		to,
		lo,
		hi,
		audioFrom,
		audioTo,
		decodeFrom: Math.max(lo, audioFrom - DECODER_REACH),
		decodeTo: Math.min(hi, audioTo + DECODER_REACH)
	};
}

// ------------------------------------------------------------------------------------ guidance

/** The guidance from each frame on, resolved; the request's own when the job has no spans. */
export function guidanceSpans(job: MusicJob): (Guidance & { from: number })[] {
	const { cot, cfgScale, cfgLyrics } = job.request;
	const spans = job.guidance?.length ? job.guidance : [{ from: 0, cfgScale, cfgLyrics }];
	return spans.map((s) => ({ from: s.from, ...resolveGuidance(cot, s.cfgScale, s.cfgLyrics) }));
}

/**
 * The streams a music job needs: those of any span that has new tokens, and the emphasis's. `end`: one
 * past the last frame it may write, where the room beside its prompt is known, which may be less than
 * was asked for.
 */
export function musicStreams(
	job: MusicJob,
	end = Math.min(
		Math.floor(job.request.duration * FRAME_RATE),
		job.request.semanticSampling.maxTokens
	)
) {
	const kept = job.keep?.length ?? 0;
	const spans = guidanceSpans(job);
	const used = spans.filter((s, i) => s.from < end && (spans[i + 1]?.from ?? Infinity) > kept);
	const guided = used.some((s) => s.guided);
	const split = used.some((s) => s.split);
	// a weight of 0 changes nothing: no stream for it
	const emphasis = (job.emphasis ?? []).filter((e) => e.weight !== 0);
	const count = 1 + Number(guided) + Number(split) + emphasis.length;
	return { spans, guided, split, emphasis, count };
}

/** What an emphasis is known by: the model makes no difference of a tag's capitals. */
const nameOf = ({ kind, text }: Pick<Emphasis, 'kind' | 'text'>) =>
	kind === 'tag' ? text.trim().toLowerCase() : text.trim();

/**
 * The request's style and lyrics without the tag or the line of `e` (every one of them that reads
 * so: a stream that still had one would be no "without"). null: it is not in them.
 */
export function withoutEmphasis(
	req: Pick<GenerateRequest, 'style' | 'lyrics'>,
	e: Pick<Emphasis, 'kind' | 'text'>
): { style: string; lyrics: string } | null {
	const name = nameOf(e);
	const separator = e.kind === 'tag' ? ',' : '\n';
	const parts = (e.kind === 'tag' ? req.style : req.lyrics).split(separator);
	const rest = parts.filter((text) => nameOf({ kind: e.kind, text }) !== name);
	if (!name || rest.length === parts.length) return null;
	// the first tag has no space before it: nor has the one that takes its place
	const joined = rest.join(separator);
	return e.kind === 'tag'
		? { style: joined.trimStart(), lyrics: req.lyrics }
		: { style: req.style, lyrics: joined };
}

// ------------------------------------------------------------------------------------ validation

const isFrame = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const isList = (v: unknown): v is unknown[] => Array.isArray(v);
const areCodes = (v: unknown) => isList(v) && v.every((c) => isFrame(c) && c < CODEC_SIZE);

function validateSelection(s: MusicJob['selection']): string | null {
	const named =
		!!s && [s.engine, s.model, s.weights, s.decoder].every((v) => typeof v === 'string' && v);
	return named ? null : 'The engine, model, weights and decoder must be named.';
}

function validateAbcIds(ids: unknown, req: GenerateRequest): string | null {
	if (ids === undefined) return null;
	if (!isList(ids) || !ids.every((c) => isFrame(c) && c < EOD))
		return 'The score’s token ids are not valid text tokens.';
	if (ids.length && req.cot !== 'off' && !req.abc.trim())
		return 'The score’s token ids came without the score itself.';
	return null;
}

function validateSpans(spans: GuidanceSpan[] | undefined): string | null {
	if (spans === undefined) return null;
	if (!isList(spans) || !spans.every((s) => !!s && typeof s === 'object'))
		return 'The guidance over time must be a list of spans.';
	for (const [i, s] of spans.entries()) {
		if (!isFrame(s.from)) return 'A guidance span must start at a whole music frame.';
		if (i === 0 ? s.from !== 0 : s.from <= spans[i - 1].from)
			return 'Guidance spans must be in order, the first from frame 0.';
	}
	return null;
}

function validateEmphasis(list: Emphasis[] | undefined, req: GenerateRequest): string | null {
	if (list === undefined) return null;
	if (!isList(list) || !list.every((e) => !!e && typeof e === 'object'))
		return 'The emphasis must be a list of tags and lines.';
	const seen = new Set<string>();
	for (const e of list) {
		if (e.kind !== 'tag' && e.kind !== 'line')
			return 'Only a style tag or a line can be emphasised.';
		if (typeof e.text !== 'string' || !e.text.trim())
			return 'An emphasis must name its tag or its line.';
		if (!(typeof e.weight === 'number' && Math.abs(e.weight) <= 10))
			return 'The weight of an emphasis must be in [−10, 10].';
		if (!withoutEmphasis(req, e))
			return e.kind === 'tag'
				? `The style has no tag “${e.text.trim()}”.`
				: `The lyrics have no line “${e.text.trim()}”.`;
		const key = `${e.kind} ${nameOf(e)}`;
		if (seen.has(key)) return `“${e.text.trim()}” is emphasised twice.`;
		seen.add(key);
	}
	return null;
}

/** What is wrong with a music job, in words for the person; null: nothing. */
export function validateMusicJob(job: MusicJob): string | null {
	const { request: req } = job;
	const problem =
		validateSelection(job.selection) ??
		validateRequest({ ...req, semanticTokens: undefined }) ??
		validateAbcIds(job.abcIds, req);
	if (problem) return problem;
	if (req.cot !== 'off' && !req.abc.trim())
		return 'The music is written to a score: give one, or turn the score off.';
	if (job.keep !== undefined && !areCodes(job.keep))
		return 'The music tokens to keep are not valid codec values (0–32767).';
	const wrong = validateSpans(job.guidance);
	if (wrong) return wrong;
	// each span's strengths by the request's own rules, and in its words
	for (const { cfgScale, cfgLyrics } of job.guidance ?? []) {
		const bounds = validateRequest({ ...req, semanticTokens: undefined, cfgScale, cfgLyrics });
		if (bounds) return bounds;
	}
	const emphasis = validateEmphasis(job.emphasis, req);
	if (emphasis) return emphasis;
	const { count } = musicStreams(job);
	if (count > MAX_STREAMS)
		return `This emphasis needs ${count} guidance streams and there is room for ${MAX_STREAMS}: emphasise ${count - MAX_STREAMS} fewer.`;
	return null;
}

function validateWindow(w: RenderWindow, frames: number): string | null {
	if (!w || typeof w !== 'object') return 'The window must say where it starts and ends.';
	if (!isFrame(w.from) || !isFrame(w.to) || w.from >= w.to)
		return 'The window must start before it ends, at whole music frames.';
	if (w.to > frames) return `The window ends at frame ${w.to}, after the song (${frames} frames).`;
	if (w.margin !== undefined && !isFrame(w.margin))
		return 'The window’s margin must be a whole number of music frames.';
	if (w.known === undefined) return null;
	const { from, to, lo, hi } = windowFrames(w, frames);
	if (!(w.known instanceof Float32Array)) return 'The known latents must be 32-bit floats.';
	if (w.known.length !== (hi - lo) * LATENT_DIM)
		return `The known latents hold ${w.known.length} values; frames ${lo} to ${hi} need ${(hi - lo) * LATENT_DIM}.`;
	const finite = (a: number, b: number) =>
		w.known!.subarray((a - lo) * LATENT_DIM, (b - lo) * LATENT_DIM).every(Number.isFinite);
	return finite(lo, from) && finite(to, hi) ? null : 'The known latents hold a broken value.';
}

/** What is wrong with a render job, in words for the person; null: nothing. */
export function validateRenderJob(job: RenderJob): string | null {
	if (!areCodes(job.tokens) || !job.tokens.length)
		return 'The music tokens to paint are missing or not valid codec values (0–32767).';
	return (
		validateSelection(job.selection) ??
		// with tokens there may be neither words nor style, as in a replay
		validateRequest({ ...job.request, semanticTokens: job.tokens }) ??
		validateAbcIds(job.abcIds, job.request) ??
		(job.window === undefined ? null : validateWindow(job.window, job.tokens.length))
	);
}
