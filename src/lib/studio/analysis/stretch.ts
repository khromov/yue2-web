// Undoes a Fit: a sound that sets off late and plays a little fast or slow comes out with beat 0 at
// the start and every beat where the project has it, its pitch unchanged (within 3 cents).

import type { Fit } from '../model';
import type { Sound } from './resample';
import { loadStretch } from './stretch-wasm';
import { varispeed } from './varispeed';

/** A rate this close to 1 is left alone: 0.05 % is 10 ms over a section of 20 seconds. */
export const RATE_TOLERANCE = 0.0005;
/**
 * A rate this close to 1 is played a little faster or slower instead, which moves the pitch by 2.6
 * cents at most: the stretcher dulls the sound there, by 8 dB at the top at 0.06 %. From 0.14 % on
 * it keeps the highs.
 */
const SLIGHT = 0.0015;

export interface StretchOptions {
	/**
	 * Where the result starts, in seconds of the fitted sound: 0 is beat 0. Below 0 keeps what
	 * comes before it (a pick-up, the start of an attack).
	 */
	from?: number;
	/** Samples a channel to make; all there is when left out. */
	frames?: number;
	onProgress?: (fraction: number) => void;
}

/** Whether a fit asks for more than moving the sound. */
export function needsStretch(fit: Fit): boolean {
	return Math.abs(fit.rate - 1) > RATE_TOLERANCE;
}

/** Seconds into the sound as made, for a moment of the fitted one. */
export function toSource(fit: Fit, seconds: number): number {
	return fit.offset + seconds * fit.rate;
}

/** The moment of the fitted sound that lies `seconds` into the sound as made. */
export function toFitted(fit: Fit, seconds: number): number {
	return (seconds - fit.offset) / fit.rate;
}

/** The samples a channel of the fitted sound from `from` to the end of the sound. */
export function fittedFrames(sound: Sound, fit: Fit, from = 0): number {
	const seconds = (sound.channels[0]?.length ?? 0) / sound.sampleRate;
	return Math.max(0, Math.round((toFitted(fit, seconds) - from) * sound.sampleRate));
}

/**
 * The sound with its fit undone: exactly `frames` samples a channel, sample n being what the sound
 * plays at `toSource(fit, from + n / sampleRate)`; silence outside it. The arrays are new ones.
 *
 * Without a stretch only the start is exact: with a rate that is left alone, cut long sounds into
 * sections, each made with its own `from`.
 */
export async function applyFit(
	sound: Sound,
	fit: Fit,
	{ from = 0, frames = fittedFrames(sound, fit, from), onProgress }: StretchOptions = {}
): Promise<Float32Array<ArrayBuffer>[]> {
	const { channels, sampleRate } = sound;
	const start = toSource(fit, from) * sampleRate;
	if (!needsStretch(fit)) {
		const first = Math.round(start);
		return channels.map((c) => {
			const out = new Float32Array(frames);
			copy(c, first, out, 0, frames);
			return out;
		});
	}
	if (Math.abs(fit.rate - 1) <= SLIGHT) {
		const out = channels.map(() => new Float32Array(frames));
		for (let n = 0; n < frames; n += sampleRate) {
			const to = Math.min(frames, n + sampleRate);
			varispeed(channels, start, fit.rate, out, n, to);
			onProgress?.(to / frames);
		}
		return out;
	}
	return stretch(channels, sampleRate, start, fit.rate, frames, onProgress);
}

/** Samples [from, from + count) of a channel, silence where it has none. */
function copy(channel: Float32Array, from: number, into: Float32Array, at: number, count: number) {
	const lo = Math.max(0, from);
	const hi = Math.min(channel.length, from + count);
	into.fill(0, at, at + count);
	if (hi > lo) into.set(channel.subarray(lo, hi), at + lo - from);
}

/** `rate` samples of the sound for one made, from sample `start` of it (which may lie between two). */
async function stretch(
	channels: readonly Float32Array[],
	sampleRate: number,
	start: number,
	rate: number,
	frames: number,
	onProgress?: (fraction: number) => void
): Promise<Float32Array<ArrayBuffer>[]> {
	const wasm = await loadStretch();
	const count = channels.length;
	wasm._presetDefault(count, sampleRate);
	wasm._reset();
	const ahead = wasm._inputLatency();
	const behind = wasm._outputLatency();
	const past = 2 * (ahead + behind);
	const block = Math.round(sampleRate / 4);
	const room = Math.max(past, block, Math.ceil(block * rate) + 2);
	const at = wasm._setBuffers(count, room);
	// Views are made anew for each use: the memory may have grown
	const input = (c: number) => new Float32Array(wasm.HEAP8.buffer, at + 4 * room * c, room);
	const output = (c: number) =>
		new Float32Array(wasm.HEAP8.buffer, at + 4 * room * (count + c), room);
	/** How far into the sound it must have been fed to make sample `n`. */
	const fed = (n: number) => Math.round(start + (n + behind) * rate) + ahead;

	const out = channels.map(() => new Float32Array(frames));
	// It starts a little early, so that the windows of the first samples are all there
	let n = -past;
	for (let c = 0; c < count; c++) copy(channels[c], fed(n) - past, input(c), 0, past);
	wasm._seek(past, rate);
	while (n < frames) {
		const make = Math.min(block, frames - n);
		const take = fed(n + make) - fed(n);
		for (let c = 0; c < count; c++) copy(channels[c], fed(n), input(c), 0, take);
		wasm._process(take, make);
		for (let c = 0; c < count; c++) {
			const skip = Math.max(0, -n);
			if (skip < make) out[c].set(output(c).subarray(skip, make), n + skip);
		}
		n += make;
		onProgress?.(Math.max(0, n) / Math.max(1, frames));
	}
	return out;
}
