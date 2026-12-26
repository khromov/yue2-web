// The samples of a stretch of a source, fades included, worked out here and not by the audio
// graph: value curves differ between engines, and these numbers can be tested without one. The
// clip's gain is left to the graph, so that it can be moved while it plays.

import { instrumentTail, notesIn, renderNotes } from './instruments';
import { CROSS, CUT, SAME, type Fade, type Plan, type Source } from './plan';
import type { SampleSource } from './sound';

/** Sources are cut at the song's whole seconds: the same pieces whatever else changes. */
export const GRID = 48000;

/** Frames [at, at + frames) of the song as one source has them. */
export interface Chunk {
	source: Source;
	at: number;
	frames: number;
	/**
	 * Cuts that playing makes, not the project, on the chunks that have a part of their fades: the
	 * song frame where the fade in is over, and where the fade out is. Else null.
	 */
	cutIn: number | null;
	cutOut: number | null;
	/** What its samples depend on: chunks with one key have the same samples. */
	key: string;
}

export interface ChunkOptions {
	/**
	 * What to do with a sound that goes on across `from`: fade it in over the 5 ms before (playing
	 * starts, a loop turns round), or, where nothing can be before (a file starts), over the 5 ms
	 * after. A note struck once that has begun has its attack whole, whatever rings from before it in
	 * the same clip. What goes on across `to` fades out over the 5 ms before it.
	 */
	cut: 'before' | 'after' | false;
	/** Only those that sound in these frames; they are the same chunks. */
	near?: { from: number; to: number };
}

/**
 * Whether a sound came out of the clip before without a fade, or goes on into the next one: the plan
 * leaves an edge of a sound bare only there. For a cut the two are one sound.
 */
const cameIn = (s: Source) => s.type === 'sound' && !s.fadeIn;
const goesOn = (s: Source) => s.type === 'sound' && !s.fadeOut;

/** The chunks that play song frames [from, to). */
export function chunksOf(plan: Plan, from: number, to: number, options: ChunkOptions): Chunk[] {
	const { cut, near } = options;
	const out: Chunk[] = [];
	const lead = cut === 'before' ? CUT : 0;
	// where a fade in at the start is over, for what was there before
	const over = from + CUT - lead;
	for (const s of plan.sources) {
		const end = s.at + s.frames;
		// the last of a sound that goes on in the next clip is what fades in before that
		if (s.at >= to || end <= (goesOn(s) ? from - lead : from)) continue;
		// What only begins to fade in, for a clip that starts at the end or later, stays out
		if (cut && end > to && s.at >= to - CROSS && !cameIn(s)) continue;
		const across = cut && (cameIn(s) || s.at < from - (lead || SAME));
		const past = goesOn(s) ? end > to - CUT : end > to;
		const last = Math.min(end, to);
		const first = Math.max(s.at, from - lead);
		const cell = near ? Math.floor(near.from / GRID) * GRID : first;
		for (let at = Math.max(first, cell); at < Math.min(last, near?.to ?? last);) {
			const next = Math.min(last, (Math.floor(at / GRID) + 1) * GRID);
			if (near && next <= near.from) {
				at = next;
				continue;
			}
			const c = {
				source: s,
				at,
				frames: next - at,
				cutIn: across && at < over ? over : null,
				cutOut: cut && past && next > to - CUT ? to : null
			};
			out.push({ ...c, key: chunkKey(c) });
			at = next;
		}
	}
	return out;
}

function chunkKey(c: Omit<Chunk, 'key'>): string {
	const { source: s, at, frames } = c;
	const end = at + frames;
	const parts: (string | number)[] = [at, frames];
	if (s.type === 'sound') parts.push(s.assetId, s.rate, s.offset - s.at, s.channels);
	else {
		parts.push(s.instrument);
		for (const n of notesIn(s.notes, at, end, instrumentTail(s.instrument)))
			parts.push(`${n.at}:${n.frames}:${n.pitch}:${n.velocity}`);
	}
	if (s.fadeIn && at < s.at + s.fadeIn.frames)
		parts.push('in', s.at, s.fadeIn.frames, s.fadeIn.shape);
	const last = s.at + s.frames;
	if (s.fadeOut && end > last - s.fadeOut.frames)
		parts.push('out', last, s.fadeOut.frames, s.fadeOut.shape);
	if (c.cutIn !== null) parts.push('from', c.cutIn);
	if (c.cutOut !== null) parts.push('to', c.cutOut);
	return parts.join(' ');
}

/** A chunk's samples: one array for a mono sound or instrument, two for a stereo one. */
export async function renderChunk(
	read: SampleSource,
	c: Omit<Chunk, 'key'>
): Promise<Float32Array<ArrayBuffer>[]> {
	const { source: s, at, frames } = c;
	const out =
		s.type === 'sound'
			? await readWhole(read, s.assetId, s.offset + at - s.at, frames, s.rate, s.channels)
			: renderNotes(s.instrument, s.notes, at, frames);
	if (s.fadeIn) fadeIn(out, at - s.at, s.fadeIn);
	if (s.fadeOut) fadeOut(out, at + frames - (s.at + s.frames), s.fadeOut);
	if (c.cutIn !== null) fadeInCut(out, c, c.cutIn);
	if (c.cutOut !== null) fadeOut(out, at + frames - c.cutOut, POWER_CUT);
	return out;
}

const POWER_CUT: Fade = { frames: CUT, shape: 'power' };

/** Fades in what goes on across a cut. Notes struck there begin by themselves: they stay as they are. */
function fadeInCut(out: Float32Array[], c: Omit<Chunk, 'key'>, over: number) {
	const { source: s, at } = c;
	const from = over - CUT;
	if (s.type === 'sound') return fadeIn(out, at - from, POWER_CUT);
	const frames = Math.min(c.frames, over - at);
	const struck = s.notes.filter((n) => n.at >= from - SAME);
	// what rings is all but those, and not the notes before alone: a hi-hat may close an earlier one
	const whole = renderNotes(s.instrument, struck, at, frames);
	if (s.fadeIn) fadeIn(whole, at - s.at, s.fadeIn);
	if (s.fadeOut) fadeOut(whole, at + frames - (s.at + s.frames), s.fadeOut);
	out.forEach((ch, side) => {
		for (let i = 0; i < frames; i++) {
			const own = whole[side][i];
			ch[i] = own + (ch[i] - own) * fadeGain(POWER_CUT, at - from + i);
		}
	});
}

/** A copy of our own (the provider may keep what it gave), whole and with the right channels. */
async function readWhole(
	read: SampleSource,
	assetId: string,
	from: number,
	frames: number,
	rate: number,
	channels: number
): Promise<Float32Array<ArrayBuffer>[]> {
	const got = await read.read(assetId, from, frames, rate);
	return Array.from({ length: channels }, (_, c) => {
		const out = new Float32Array(frames);
		const ch = got[Math.min(c, got.length - 1)];
		if (ch) out.set(ch.length > frames ? ch.subarray(0, frames) : ch);
		return out;
	});
}

/** The gain of a fade-in `i` samples after its start; a fade-out is the same backwards. */
export function fadeGain({ frames, shape }: Fade, i: number): number {
	const t = (i + 0.5) / frames;
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	return shape === 'power' ? Math.sin((Math.PI / 2) * t) : t;
}

/** `done`: how many frames of the fade lie before the first sample. */
export function fadeIn(channels: Float32Array[], done: number, fade: Fade) {
	for (const ch of channels) {
		const n = Math.min(ch.length, fade.frames - done);
		for (let i = 0; i < n; i++) ch[i] *= fadeGain(fade, done + i);
	}
}

/** `past`: how many frames after the fade's end the samples end (below 0: before it). */
export function fadeOut(channels: Float32Array[], past: number, fade: Fade) {
	for (const ch of channels) {
		const end = ch.length - past; // the fade's end, in samples of ch
		for (let i = Math.max(0, end - fade.frames); i < ch.length; i++)
			ch[i] *= fadeGain(fade, end - 1 - i);
	}
}
