// From what the microphone gave to a take in its place: packets to one sound with its gaps, the
// delay of the round trip taken out, a loop's rounds as takes of their own. All of it without a
// microphone or an audio context.

import { newId, type Take } from '../model';
import type { Pass } from './player';
import { beatOfFrame, frameOfBeat, RATE } from './sound';

/** Samples that came in one after the other. */
export interface Packet {
	/** Context frame of the first. */
	frame: number;
	/** As many as the input has. */
	channels: Float32Array<ArrayBuffer>[];
}

/** A stretch that was lost: silence in the sound. */
export interface Gap {
	/** Seconds into the sound. */
	at: number;
	seconds: number;
}

/** What was sung to one round of the song (a loop has many). */
export interface Round {
	/** Quarter notes from the song's start, and how many it holds. */
	start: number;
	length: number;
	/** Seconds into the sound where `start` lies, the delay taken out: Take.from. */
	from: number;
}

export interface Recording {
	/** One array for a mono input, or when only one side had a sound; else two. */
	channels: Float32Array<ArrayBuffer>[];
	frames: number;
	/** The newest last. Empty: it was stopped before the start. */
	rounds: Round[];
	/** Seconds that were taken out: from a frame being computed to its sound coming in again. */
	latency: number;
	gaps: Gap[];
	/** The loudest sample; from 1 on the input was too loud and is distorted. */
	peak: number;
}

/** Lost stretches up to this long are bridged, not silent: a straight line clicks less. */
const BRIDGE = 480;

/** Puts packets together. Where frames are missing there is silence, or a line over a short hole. */
export function assemble(packets: readonly Packet[]): {
	channels: Float32Array<ArrayBuffer>[];
	first: number;
	gaps: Gap[];
} {
	const sorted = packets.filter((p) => p.channels[0]?.length).sort((a, b) => a.frame - b.frame);
	if (!sorted.length) return { channels: [new Float32Array(0)], first: 0, gaps: [] };
	const first = sorted[0].frame;
	const end = sorted.reduce((e, p) => Math.max(e, p.frame + p.channels[0].length), 0);
	const count = Math.min(2, Math.max(...sorted.map((p) => p.channels.length)));
	const channels = Array.from({ length: count }, () => new Float32Array(end - first));
	const gaps: Gap[] = [];
	let at = first;
	for (const p of sorted) {
		const lost = p.frame - at;
		if (lost > 0) gaps.push({ at: (at - first) / RATE, seconds: lost / RATE });
		channels.forEach((out, c) => {
			out.set(p.channels[Math.min(c, p.channels.length - 1)], p.frame - first);
			if (lost <= 0 || lost > BRIDGE) return;
			const [from, to] = [out[at - first - 1], out[p.frame - first]];
			for (let i = 0; i < lost; i++)
				out[at - first + i] = from + ((to - from) * (i + 1)) / (lost + 1);
		});
		at = Math.max(at, p.frame + p.channels[0].length);
	}
	return { channels, first, gaps };
}

/**
 * A stereo input that is really one microphone becomes mono: both sides the same, or one of them
 * silent (a microphone in the first socket of an interface).
 */
export function trueChannels<T extends Float32Array>(channels: T[]): T[] {
	if (channels.length < 2) return channels;
	const [l, r] = channels;
	let left = 0;
	let right = 0;
	let differ = 0;
	for (let i = 0; i < l.length; i++) {
		left += l[i] * l[i];
		right += r[i] * r[i];
		differ += (l[i] - r[i]) ** 2;
	}
	const loud = Math.max(left, right);
	// 50 dB below the other: the hiss of an open socket, or the last bit of a copy
	const nothing = loud * 1e-5;
	if (differ <= nothing || right <= nothing) return [l];
	if (left <= nothing) return [r];
	return channels;
}

/** Shorter than this a round is what was left over when it was stopped, seconds. */
const SCRAP = 0.25;

/**
 * Which part of a recording was made to which part of the song. `first` is the context frame of
 * the sound's first sample, `latency` in frames, `punch` in quarter notes: what lies outside it is
 * lead-in, which stays in the sound and out of the rounds. Each pass goes by the tempo it was
 * played at: that may have changed since.
 */
export function roundsOf(
	history: readonly Pass[],
	sound: { first: number; frames: number },
	latency: number,
	punch: { from: number; to: number | null }
): Round[] {
	const out: Round[] = [];
	history.forEach((p, i) => {
		const { tempo } = p;
		const punchIn = frameOfBeat(punch.from, tempo);
		const punchOut = punch.to === null ? Infinity : frameOfBeat(punch.to, tempo);
		// where song frame 0 lies in the sound if this pass is right
		const zero = p.when - p.from + latency - sound.first;
		const next = history[i + 1];
		const until = next ? next.when - next.countIn : Infinity;
		const start = Math.max(p.from, punchIn, -zero);
		const end = Math.min(p.to, punchOut, until - p.when + p.from, sound.frames - zero);
		if (end - start < SCRAP * RATE) return;
		out.push({
			start: beatOfFrame(start, tempo),
			length: beatOfFrame(end - start, tempo),
			from: (start + zero) / RATE
		});
	});
	return out;
}

/** A take for a clip that starts at `round.start`. The sound is stored under `assetId`. */
export function recordedTake(r: Recording, round: Round, assetId: string): Take {
	return {
		id: newId(),
		createdAt: Date.now(),
		origin: { type: 'recording', latency: r.latency },
		assetId,
		from: round.from,
		fit: null,
		notes: [],
		madeFor: null,
		kept: false
	};
}

/** The take heard later (above 0) or earlier by some seconds: the delay corrected by ear. */
export function nudge(take: Take, seconds: number): Take {
	const { origin } = take;
	return {
		...take,
		from: take.from - seconds,
		origin: origin.type === 'recording' ? { ...origin, latency: origin.latency - seconds } : origin
	};
}

// ------------------------------------------------------------------------------------ calibration

/** Test sounds are played this far apart, seconds: a longer delay than that is not found. */
export const TEST_GAP = 0.5;
export const TEST_COUNT = 6;
const LONGEST = 0.42;

/** The sound to listen for: a quick sweep, which nothing in a room is like. */
export function testSound(): Float32Array<ArrayBuffer> {
	const out = new Float32Array(600);
	const seconds = out.length / RATE;
	for (let i = 0; i < out.length; i++) {
		const t = i / RATE;
		const hz = 900 + ((5000 - 900) * t) / seconds / 2;
		out[i] = 0.5 * Math.sin(2 * Math.PI * hz * t) * Math.sin((Math.PI * (i + 0.5)) / out.length);
	}
	return out;
}

export interface Calibration {
	/** Seconds from a frame being computed to its sound coming in again. */
	latency: number;
	/** How far the sounds that were heard differ, seconds. */
	spread: number;
	/** How many of TEST_COUNT were heard. */
	heard: number;
}

/**
 * Finds the test sounds in a recording. `starts`: the frames of the recording they were computed
 * at. null: too few were heard, or they don't agree (no speaker, headphones on, too much noise).
 */
export function findTests(recording: Float32Array, starts: readonly number[]): Calibration | null {
	const sound = testSound();
	const found: number[] = [];
	for (const start of starts) {
		const at = findSound(recording, sound, start, Math.round(LONGEST * RATE));
		if (at !== null) found.push(at - start);
	}
	if (!found.length) return null;
	const sorted = [...found].sort((a, b) => a - b);
	const median = sorted[Math.floor(sorted.length / 2)];
	const agree = found.filter((f) => Math.abs(f - median) <= 0.002 * RATE);
	if (agree.length < Math.ceil((starts.length * 2) / 3)) return null;
	const mean = agree.reduce((s, f) => s + f, 0) / agree.length;
	return {
		latency: mean / RATE,
		spread: (Math.max(...agree) - Math.min(...agree)) / RATE,
		heard: agree.length
	};
}

/** Where in [from, from + reach] the recording is most like the sound; null: nowhere enough. */
function findSound(
	x: Float32Array,
	sound: Float32Array,
	from: number,
	reach: number
): number | null {
	from = Math.max(0, from); // the input may have opened after the first was played
	const n = sound.length;
	const own = Math.sqrt(sound.reduce((s, v) => s + v * v, 0));
	const last = Math.min(from + reach, x.length - n);
	const alike = new Float32Array(Math.max(0, last - from + 1));
	let energy = 0;
	for (let i = 0; i < n; i++) energy += (x[from + i] ?? 0) ** 2;
	let best = 0;
	for (let at = from; at <= last; at++) {
		let dot = 0;
		for (let i = 0; i < n; i++) dot += x[at + i] * sound[i];
		// a speaker may turn the sound upside down
		alike[at - from] = energy > 1e-9 ? Math.abs(dot) / (own * Math.sqrt(energy)) : 0;
		best = Math.max(best, alike[at - from]);
		energy = Math.max(0, energy + (x[at + n] ?? 0) ** 2 - x[at] ** 2);
	}
	// noise of this length reaches about 0.2 by chance
	if (best < 0.35) return null;
	// the first that is nearly as good: what comes later is the room
	return from + alike.findIndex((v, i) => v >= 0.8 * best && v >= (alike[i + 1] ?? 0));
}
