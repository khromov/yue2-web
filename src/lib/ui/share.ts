// Share links: a take's seeds and settings in the page's fragment (#song=…), so that whoever
// opens the link finds the form set to make the same song. A fragment never reaches a server.
//
// The link holds the whole request, not a diff against the defaults: a later version may change
// the defaults, and the link must still make the song it was made from. It holds JSON, deflated
// and in base64url. A song that sang a score it was given (planned before, typed in, or a new
// take's) carries the score's exact token ids too: the text, encoded again, may not give the
// same ids, and the prompt would differ.

import { CONTEXT, VOCAB_SIZE } from '../yue2/constants';
import type { Selection } from '../yue2/pipeline';
import { defaultRequest, validateRequest, type GenerateRequest } from '../yue2/request';
import { mergeSettings } from './settings';
import type { Take } from './takes-db';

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
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** A score sung as given, not one the run wrote (pipeline.ts reads it so). */
const givenScore = (r: GenerateRequest) => r.cot !== 'off' && !!r.abc.trim();

/** What a link to `take` holds. */
export function sharedSongOf(take: Take): SharedSong {
	const request = { ...take.request };
	delete request.semanticTokens;
	return {
		selection: { ...take.selection },
		request: {
			...request,
			abcSampling: { ...request.abcSampling },
			semanticSampling: { ...request.semanticSampling },
			lmSeed: take.lmSeed,
			seed: take.seed,
			// Only the WebGPU · GGUF engine has fast mode; its takes from before fast mode don't say,
			// and ran the exact kernels
			fast: take.selection.engine === 'webgpu-gguf' ? take.request.fast === true : undefined
		},
		abcIds: givenScore(take.request) && take.abcIds?.length ? [...take.abcIds] : undefined,
		remote: take.remote === true ? true : undefined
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
		remote: song.remote
	});
	const deflated = await transform(
		new TextEncoder().encode(json),
		new CompressionStream('deflate-raw')
	);
	return toBase64Url(deflated!);
}

/** The link to `take` on this page: its address without the query string (?mock, ?models=). */
export async function shareLink(take: Take, page: string): Promise<string> {
	const url = new URL(page);
	url.search = '';
	url.hash = `${SHARE_KEY}=${await encodeSharedSong(sharedSongOf(take))}`;
	return url.href;
}

/** The link's value in a fragment (`location.hash`), or null when it holds no link. */
export function sharedFragment(hash: string): string | null {
	return new URLSearchParams(hash.replace(/^#/, '')).get(SHARE_KEY);
}

const isTokenId = (n: unknown) =>
	Number.isInteger(n) && (n as number) >= 0 && (n as number) < VOCAB_SIZE;

/**
 * The song a link holds, checked as a whole: null when anything in it isn't valid (a link cut
 * short, edited, or from a newer version), since a song changed to fit would be another song.
 * Fields it lacks (a link from before they were added) take today's defaults; fields this
 * version doesn't know are dropped.
 */
export function parseSharedSong(value: unknown): SharedSong | null {
	if (!isObject(value) || value.v !== VERSION) return null;
	const { selection, request, abcIds, remote } = value;
	if (!isObject(selection) || !isObject(request)) return null;
	if (remote !== undefined && typeof remote !== 'boolean') return null;
	const fields = ['engine', 'model', 'weights', 'decoder'] as const;
	if (!fields.every((f) => typeof selection[f] === 'string' && selection[f])) return null;
	const defaults = defaultRequest();
	// the sampling parameters as a whole too: mergeSettings() would put the defaults instead
	const nested = ['abcSampling', 'semanticSampling'] as const;
	if (nested.some((k) => Object.hasOwn(request, k) && !isObject(request[k]))) return null;
	const merged = mergeSettings(defaults, request);
	if (validateRequest(merged) !== null) return null;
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
	return {
		selection: Object.fromEntries(fields.map((f) => [f, selection[f]])) as unknown as Selection,
		request: merged,
		abcIds: abcIds && givenScore(merged) ? (abcIds as number[]) : undefined,
		remote: remote === true ? true : undefined
	};
}

/** The song in a fragment's value (sharedFragment()), or null when it can't be read. */
export async function decodeSharedSong(fragment: string): Promise<SharedSong | null> {
	const bytes = fromBase64Url(fragment);
	if (!bytes || bytes.length > MAX_BYTES) return null;
	try {
		const inflated = await transform(bytes, new DecompressionStream('deflate-raw'), MAX_BYTES);
		if (!inflated) return null;
		return parseSharedSong(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(inflated)));
	} catch {
		return null;
	}
}
