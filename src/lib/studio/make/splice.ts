// A stretch of a song made anew and set into the song: its tokens, its latents, its sound. What
// lies outside the stretch comes out as it went in, value for value; the crossfades are inside.
//
// Sound is stored in 24 bits (store/wav.ts). That keeps it to the sample too, as long as the song
// stays within 1. One that passes it is divided by its peak in the file, and with another peak its
// samples are rounded anew: then they are the old ones to within one step of the 24 bits, which
// nobody can hear.

import { HOP, LATENT_DIM, SAMPLE_RATE } from '../../yue2/constants';
import type { RenderResult } from '../../yue2/edit-types';
import { LEAD } from './songs';

/** In music frames. The old song goes on at `resume`, which lands on `to`; null: it doesn't. */
export interface Cut {
	from: number;
	to: number;
	resume: number | null;
}

/** Samples of a crossfade. A cut lies at least this long before its beat (songs.ts, LEAD). */
export const CROSS = Math.round(LEAD * SAMPLE_RATE);

/** Samples in which a sound stops that has nothing to cross with: no click, and hardly a gap. */
const BRIEF = Math.round(0.01 * SAMPLE_RATE);

/** Frames of the song with the stretch in it. */
export function framesAfter(cut: Cut, before: number): number {
	return cut.resume === null ? cut.to : cut.to + before - cut.resume;
}

/** `draft` begins with the tokens that were kept, as the engine returns them. */
export function spliceTokens(draft: readonly number[], old: readonly number[], cut: Cut): number[] {
	return [
		...old.slice(0, cut.from),
		...draft.slice(cut.from, cut.to),
		...(cut.resume === null ? [] : old.slice(cut.resume))
	];
}

export function spliceLatents(fresh: Float32Array, old: Float32Array, cut: Cut): Float32Array {
	const frames = framesAfter(cut, old.length / LATENT_DIM);
	const out = new Float32Array(frames * LATENT_DIM);
	out.set(old.subarray(0, cut.from * LATENT_DIM));
	out.set(fresh.subarray(0, (cut.to - cut.from) * LATENT_DIM), cut.from * LATENT_DIM);
	if (cut.resume !== null) out.set(old.subarray(cut.resume * LATENT_DIM), cut.to * LATENT_DIM);
	return out;
}

/** What is known of the new song's frames [lo, hi): all but the stretch, which is left at 0. */
export function knownLatents(old: Float32Array, cut: Cut, lo: number, hi: number): Float32Array {
	const nothing = new Float32Array((cut.to - cut.from) * LATENT_DIM);
	return spliceLatents(nothing, old, cut).slice(lo * LATENT_DIM, hi * LATENT_DIM);
}

/** Planar stereo in and out. `made` is what the engine painted for the window [from, to). */
export function spliceSound(
	made: Pick<RenderResult, 'audio' | 'audioFrom' | 'audioFrames'>,
	old: Float32Array,
	cut: Cut
): Float32Array<ArrayBuffer> {
	const before = old.length / 2;
	const [from, to] = [cut.from * HOP, cut.to * HOP];
	const resume = cut.resume === null ? null : cut.resume * HOP;
	const length = resume === null ? to : to + Math.max(0, before - resume);
	const offset = from - made.audioFrom * HOP;
	const cross = Math.min(CROSS, Math.floor((to - from) / 2));
	const brief = Math.min(BRIEF, cross);
	const out = new Float32Array(2 * length);
	// where each side's channels begin in its own array
	const sides = [0, 1].map((c) => ({
		out: out.subarray(c * length, (c + 1) * length),
		old: old.subarray(c * before, (c + 1) * before),
		made: made.audio.subarray(c * made.audioFrames * HOP, (c + 1) * made.audioFrames * HOP)
	}));
	for (const side of sides) {
		side.out.set(side.old.subarray(0, from));
		side.out.set(side.made.subarray(offset, offset + to - from), from);
		if (resume !== null) side.out.set(side.old.subarray(resume), to);
	}
	const mix = (at: number, oldAt: number, rising: boolean) => {
		const heard = sides.map((s) => ({
			old: s.old.subarray(oldAt, oldAt + cross),
			made: s.out.slice(at, at + cross)
		}));
		const like = likeness(heard);
		for (const [c, { old: was, made: is }] of heard.entries()) {
			for (let i = 0; i < is.length; i++) {
				const x = (i + 0.5) / cross;
				const w = rising ? x : 1 - x;
				const level = Math.sqrt(w * w + (1 - w) * (1 - w) + 2 * like * w * (1 - w));
				sides[c].out[at + i] = (w * is[i] + (1 - w) * (was[i] ?? 0)) / level;
			}
		}
	};
	if (from > 0) mix(from, from, true);
	if (resume !== null && resume >= cross) mix(to - cross, resume - cross, false);
	else if (resume !== null) {
		// Set before the song's own first sound, which has nothing ahead of it to cross with. A long
		// fade would be a hole before the first beat; the new sound plays on and goes over to where
		// the old one begins just before the cut, or it would click
		for (const { out: made, old: was } of sides) {
			for (let i = 0; i < brief; i++) {
				const w = (i + 1) / brief;
				made[to - brief + i] = (1 - w) * made[to - brief + i] + w * (was[resume] ?? 0);
			}
		}
	}
	return out;
}

/**
 * How alike two sounds are where they cross, 0..1. The same sound twice adds up by itself; the less
 * alike they are, the more a crossfade must lift the middle to stay as loud.
 */
function likeness(heard: readonly { old: Float32Array; made: Float32Array }[]): number {
	let both = 0;
	let was = 0;
	let is = 0;
	for (const { old, made } of heard) {
		for (let i = 0; i < Math.min(old.length, made.length); i++) {
			both += old[i] * made[i];
			was += old[i] * old[i];
			is += made[i] * made[i];
		}
	}
	const size = Math.sqrt(was * is);
	return size > 0 ? Math.max(0, Math.min(1, both / size)) : 1;
}

/** Samples [from, to) of a planar stereo sound. */
export function cutSound(
	planar: Float32Array,
	from: number,
	to: number
): Float32Array<ArrayBuffer> {
	const frames = planar.length / 2;
	const out = new Float32Array(2 * (to - from));
	out.set(planar.subarray(from, to));
	out.set(planar.subarray(frames + from, frames + to), to - from);
	return out;
}
