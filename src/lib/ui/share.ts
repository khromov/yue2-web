// Share links: a take's seeds and settings in the page's fragment (#song=…), so that whoever
// opens the link finds the form set to make the same song. A fragment never reaches a server.
//
// The link holds the whole request, not a diff against the defaults: a later version may change
// the defaults, and the link must still make the song it was made from. It holds JSON, deflated
// and in base64url. A song that sang a score it was given (planned before, typed in, or a new
// take's) carries the score's exact token ids too: the text, encoded again, may not give the
// same ids, and the prompt would differ. A new take whose music was written by another run than
// its own (fast mode switched, another engine or machine) carries its music tokens: its request
// alone would write other music.
//
// Fields a link lacks take today's defaults (a link from before they were added). So a field
// added later must default to what older links meant, or VERSION goes up.

import { CODEC_SIZE, CONTEXT, VOCAB_SIZE } from '../yue2/constants';
import type { Selection } from '../yue2/pipeline';
import { defaultRequest, validateRequest, type GenerateRequest } from '../yue2/request';
import { mergeSettings } from './settings';
import type { MusicOrigin, Take } from './takes-db';

/** The fragment's key: #song=… */
export const SHARE_KEY = 'song';
const VERSION = 1;
/** No link needs more, deflated or not: a longer one is refused, unread past this. */
const MAX_BYTES = 1 << 20;

export interface SharedSong {
	selection: Selection;
	/** The request as the take ran: seeds resolved, no music tokens. */
	request: GenerateRequest;
	/** The score's exact token ids, when the take sang a score it was given. */
	abcIds?: number[];
	/** Made on the remote server: run there, on the same GPU, it comes out the same. */
	remote?: true;
	/** The take's music tokens (codec values), when its request alone would write other music. */
	music?: number[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** A score sung as given, not one the run wrote (pipeline.ts reads it so). */
const givenScore = (r: GenerateRequest) => r.cot !== 'off' && !!r.abc.trim();

/** Fast mode as a take ran it: only the WebGPU · GGUF engine has it; before it, exact kernels. */
const fastOf = (take: Take) =>
	take.selection.engine === 'webgpu-gguf' ? take.request.fast === true : undefined;

/** What wrote a take's music when the take wrote it itself. */
export function originOf(take: Take): MusicOrigin {
	return { selection: { ...take.selection }, fast: fastOf(take), remote: take.remote === true };
}

const sameOrigin = (a: MusicOrigin, b: MusicOrigin) =>
	a.selection.engine === b.selection.engine &&
	a.selection.model === b.selection.model &&
	a.selection.weights === b.selection.weights &&
	a.selection.decoder === b.selection.decoder &&
	(a.fast ?? null) === (b.fast ?? null) &&
	!!a.remote === !!b.remote;

/**
 * A take whose request, run again, would write other music than it sang: a new take (its music
 * replayed from `parent`) whose music came from another engine, files, fast mode or machine, or
 * from one not known any more (the parent gone, before takes said), or that sang it without a
 * score its request asks for (a replay without one: pipeline.ts); or a take of a link's music.
 */
export function carriesMusic(take: Take, parent?: Take): boolean {
	// music a link carried: what wrote it isn't known here
	if (take.music === null) return true;
	if (take.parent === undefined) return false;
	if (take.request.cot !== 'off' && !take.score.trim()) return true;
	const origin =
		take.music ?? (parent && (parent.music !== undefined ? parent.music : originOf(parent)));
	return !origin || !sameOrigin(origin, originOf(take));
}

/** What a link to `take` holds; `parent`, the take it is a new take of, if still there. */
export function sharedSongOf(take: Take, parent?: Take): SharedSong {
	const request = { ...take.request };
	delete request.semanticTokens;
	// a score "off" doesn't sing is no part of the song: no draft left in the editor goes along
	if (request.cot === 'off') request.abc = '';
	return {
		selection: { ...take.selection },
		request: {
			...request,
			abcSampling: { ...request.abcSampling },
			semanticSampling: { ...request.semanticSampling },
			lmSeed: take.lmSeed,
			seed: take.seed,
			fast: fastOf(take)
		},
		abcIds: givenScore(request) && take.abcIds?.length ? [...take.abcIds] : undefined,
		remote: take.remote === true ? true : undefined,
		music: carriesMusic(take, parent) ? [...take.tokens] : undefined
	};
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
	try {
		const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
		return Uint8Array.from(binary, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

/** Music tokens (0..32767) as base64url, two bytes each, little-endian. */
export function packMusic(tokens: number[]): string {
	const bytes = new Uint8Array(tokens.length * 2);
	tokens.forEach((t, i) => {
		bytes[2 * i] = t & 0xff;
		bytes[2 * i + 1] = t >> 8;
	});
	return toBase64Url(bytes);
}

/** packMusic() read back: null unless 1 to CONTEXT valid codec values. */
export function unpackMusic(text: unknown): number[] | null {
	const bytes = typeof text === 'string' ? fromBase64Url(text) : null;
	if (!bytes || bytes.length % 2 || bytes.length < 2 || bytes.length > 2 * CONTEXT) return null;
	const tokens = Array.from(
		{ length: bytes.length / 2 },
		(_, i) => bytes[2 * i] | (bytes[2 * i + 1] << 8)
	);
	return tokens.every((t) => t < CODEC_SIZE) ? tokens : null;
}

/** `bytes` through a (de)compression stream; null past `limit` bytes out. */
async function transform(
	bytes: Uint8Array<ArrayBuffer>,
	stream: CompressionStream | DecompressionStream,
	limit = Infinity
): Promise<Uint8Array<ArrayBuffer> | null> {
	const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > limit) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const out = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		out.set(c, at);
		at += c.length;
	}
	return out;
}

/** The fragment's value for `song` (without #song=). */
export async function encodeSharedSong(song: SharedSong): Promise<string> {
	const json = JSON.stringify({
		v: VERSION,
		selection: song.selection,
		request: song.request,
		abcIds: song.abcIds,
		remote: song.remote,
		music: song.music && packMusic(song.music)
	});
	const deflated = await transform(
		new TextEncoder().encode(json),
		new CompressionStream('deflate-raw')
	);
	return toBase64Url(deflated!);
}

/**
 * The link to `take` (`parent`: the take it is a new take of, if still there) on this page: its
 * address without the query string (?mock, ?models=).
 */
export async function shareLink(take: Take, page: string, parent?: Take): Promise<string> {
	const url = new URL(page);
	url.search = '';
	url.hash = `${SHARE_KEY}=${await encodeSharedSong(sharedSongOf(take, parent))}`;
	return url.href;
}

/** The link's value in a fragment (`location.hash`), or null when it holds no link. */
export function sharedFragment(hash: string): string | null {
	return new URLSearchParams(hash.replace(/^#/, '')).get(SHARE_KEY);
}

const isTokenId = (n: unknown) =>
	Number.isInteger(n) && (n as number) >= 0 && (n as number) < VOCAB_SIZE;

/** An engine, model, weights or decoder id: the page names one it doesn't know as it is. */
const isId = (v: unknown) => typeof v === 'string' && /^[\w.+-]{1,64}$/.test(v);

/**
 * The song a link holds, checked as a whole: null when anything in it isn't valid (a link cut
 * short, edited, or from a newer version), since a song changed to fit would be another song.
 * Fields it lacks take today's defaults; fields this version doesn't know are dropped.
 */
export function parseSharedSong(value: unknown): SharedSong | null {
	if (!isObject(value) || value.v !== VERSION) return null;
	const { selection, request, abcIds, remote, music } = value;
	if (!isObject(selection) || !isObject(request)) return null;
	if (remote !== undefined && typeof remote !== 'boolean') return null;
	const fields = ['engine', 'model', 'weights', 'decoder'] as const;
	if (!fields.every((f) => isId(selection[f]))) return null;
	const defaults = defaultRequest();
	// the sampling parameters as a whole too: mergeSettings() would put the defaults instead
	const nested = ['abcSampling', 'semanticSampling'] as const;
	if (nested.some((k) => Object.hasOwn(request, k) && !isObject(request[k]))) return null;
	const merged = mergeSettings(defaults, request);
	// valid as the form makes it: the style without the separator the tag picker leaves
	// (app.svelte.ts effectiveRequest())
	const style = typeof merged.style === 'string' ? merged.style.trim().replace(/[\s,]+$/, '') : 0;
	if (validateRequest({ ...merged, style } as GenerateRequest) !== null) return null;
	// seeds as run (−1 would draw new ones), the guard on or off
	if (merged.lmSeed < 0 || merged.seed < 0 || typeof merged.scoreGuard !== 'boolean') return null;
	if (
		abcIds !== undefined &&
		!(
			Array.isArray(abcIds) &&
			abcIds.length > 0 &&
			abcIds.length <= CONTEXT &&
			abcIds.every(isTokenId)
		)
	) {
		return null;
	}
	const tokens = music === undefined ? undefined : unpackMusic(music);
	if (tokens === null) return null;
	return {
		selection: Object.fromEntries(fields.map((f) => [f, selection[f]])) as unknown as Selection,
		request: merged,
		abcIds: abcIds && givenScore(merged) ? (abcIds as number[]) : undefined,
		remote: remote === true ? true : undefined,
		music: tokens
	};
}

/** The song in a fragment's value (sharedFragment()), or null when it can't be read. */
export async function decodeSharedSong(fragment: string): Promise<SharedSong | null> {
	// refused before reading: no base64 longer than MAX_BYTES once decoded
	if (fragment.length > Math.ceil((MAX_BYTES * 4) / 3)) return null;
	const bytes = fromBase64Url(fragment);
	if (!bytes) return null;
	try {
		const inflated = await transform(bytes, new DecompressionStream('deflate-raw'), MAX_BYTES);
		if (!inflated) return null;
		return parseSharedSong(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(inflated)));
	} catch {
		return null;
	}
}
