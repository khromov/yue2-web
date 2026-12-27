// How the studio's jobs travel to a server: the latents of a render as base64 in its JSON. The page
// packs them. unpackWindow() is what the server does with them (backend/src/request.blood), for tests.

import { LATENT_DIM } from '../yue2/constants';
import { windowFrames } from '../yue2/edit-request';
import { WINDOW_MARGIN, type RenderJob, type RenderWindow } from '../yue2/edit-types';
import type { RemoteRenderJob, RemoteWindow } from './protocol';

/** Bytes turned into text at once: more would overflow the call's argument list. */
const CHUNK = 0x8000;

export function floatsToBase64(x: Float32Array): string {
	const bytes = new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
	let s = '';
	for (let i = 0; i < bytes.length; i += CHUNK)
		s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
	return btoa(s);
}

/** null when it isn't the base64 of whole float32 values. */
export function base64ToFloats(text: string): Float32Array<ArrayBuffer> | null {
	let s: string;
	try {
		s = atob(text);
	} catch {
		return null;
	}
	if (s.length % 4) return null;
	const bytes = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
	return new Float32Array(bytes.buffer);
}

/** A window of a song of `frames` frames as it travels. */
export function packWindow(w: RenderWindow, frames: number): RemoteWindow {
	const { lo, hi } = windowFrames(w, frames);
	const out: RemoteWindow = { from: w.from, to: w.to, margin: w.margin ?? WINDOW_MARGIN };
	if (!w.known) return out;
	if (w.known.length !== (hi - lo) * LATENT_DIM)
		throw new Error(
			`The known latents hold ${w.known.length / LATENT_DIM} frames, the window and its margins ${hi - lo}.`
		);
	const before = w.known.subarray(0, (w.from - lo) * LATENT_DIM);
	const after = w.known.subarray((w.to - lo) * LATENT_DIM);
	const margins = new Float32Array(before.length + after.length);
	margins.set(before);
	margins.set(after, before.length);
	// a window with nothing around it has nothing to hold on to
	if (margins.length) out.known = floatsToBase64(margins);
	return out;
}

/**
 * The window as the engine takes it, its known latents laid out over the whole span again (zeros
 * inside, where they are ignored). null: `known` isn't the latents of its margins.
 */
export function unpackWindow(w: RemoteWindow, frames: number): RenderWindow | null {
	const out: RenderWindow = { from: w.from, to: w.to, margin: w.margin };
	if (w.known === undefined) return out;
	const { lo, hi } = windowFrames(w, frames);
	const margins = base64ToFloats(w.known);
	const before = (w.from - lo) * LATENT_DIM;
	const after = (hi - w.to) * LATENT_DIM;
	if (margins?.length !== before + after) return null;
	const known = new Float32Array((hi - lo) * LATENT_DIM);
	known.set(margins.subarray(0, before));
	known.set(margins.subarray(before), known.length - after);
	out.known = known;
	return out;
}

export function packRender(job: RenderJob): RemoteRenderJob {
	const { window, ...rest } = job;
	return {
		kind: 'render',
		...rest,
		...(window && { window: packWindow(window, job.tokens.length) })
	};
}
