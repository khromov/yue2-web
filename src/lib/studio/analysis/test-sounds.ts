// Sounds with known contents, made for the unit tests of the listening tools: small, and the same
// on every run.

import type { ChordSpan } from '../model';
import { chordPitches, nearestChord } from '../theory/chords';
import type { Sound } from './resample';

export const RATE = 48000;

/** Numbers in -1..1, always the same ones for a seed. */
export function noise(seed: number): () => number {
	let s = (seed * 48271 + 11) % 2147483647;
	return () => {
		s = (s * 48271) % 2147483647;
		return (s / 2147483647) * 2 - 1;
	};
}

export function silence(seconds: number): Float32Array<ArrayBuffer> {
	return new Float32Array(Math.round(seconds * RATE));
}

export function sound(...channels: Float32Array[]): Sound {
	return { channels, sampleRate: RATE };
}

/** Adds a tone of `partials` harmonics that starts at once and dies away. */
export function pluck(
	into: Float32Array,
	at: number,
	pitch: number,
	seconds: number,
	level: number,
	partials = 5
) {
	const hz = 440 * 2 ** ((pitch - 69) / 12);
	const from = Math.round(at * RATE);
	for (let i = Math.max(0, -from); i < seconds * RATE && from + i < into.length; i++) {
		const t = i / RATE;
		const envelope =
			level * Math.min(1, t / 0.004) * Math.exp(-2.5 * t) * Math.min(1, (seconds - t) / 0.02);
		for (let h = 1; h <= partials; h++)
			into[from + i] += (envelope / h) * Math.sin(2 * Math.PI * hz * h * t);
	}
}

/** Adds a drum: low 0 is all noise (a hat), 1 all tone (a kick). */
export function hit(
	into: Float32Array,
	at: number,
	low: number,
	level: number,
	random: () => number
) {
	const from = Math.round(at * RATE);
	for (let i = Math.max(0, -from); i < 0.5 * RATE && from + i < into.length; i++) {
		const t = i / RATE;
		const tone = Math.sin(2 * Math.PI * (55 * t + 2 * (1 - Math.exp(-t / 0.03))));
		into[from + i] +=
			level * (low * tone * Math.exp(-t / 0.06) + (1 - low) * random() * Math.exp(-t / 0.02));
	}
}

export interface BandOptions {
	tempo: number;
	chords: readonly ChordSpan[];
	/** Where beat 0 lies, and how much slower than written it plays (Fit). */
	offset?: number;
	rate?: number;
	/** Beats a bar, for the drums. */
	bar?: number;
	drums?: boolean;
	/** Chord tones on every eighth, else one chord a span. */
	eighths?: boolean;
	seed?: number;
}

/** A little band playing chords: bass on the changes, plucked chords, a kick, a snare and hats. */
export function band({
	tempo,
	chords,
	offset = 0,
	rate = 1,
	bar = 4,
	drums = true,
	eighths = true,
	seed = 1
}: BandOptions): Float32Array<ArrayBuffer> {
	const random = noise(seed);
	const beats = chords.reduce((s, c) => s + c.beats, 0);
	const beat = (60 / tempo) * rate;
	const out = silence(Math.max(0, offset) + beats * beat + 0.5);
	const at = (b: number) => offset + b * beat;
	let from = 0;
	for (const span of chords) {
		const chord = nearestChord(span.chord)?.chord;
		if (chord) {
			const pitches = chordPitches(chord, 55);
			pluck(out, at(from), pitches[0] - 12, span.beats * beat, 0.25);
			for (let b = 0; b < span.beats; b += eighths ? 0.5 : span.beats)
				for (const p of pitches)
					pluck(out, at(from + b), p, eighths ? 0.5 * beat : span.beats * beat, 0.08);
		}
		from += span.beats;
	}
	if (drums)
		for (let b = 0; b < beats; b += 0.5) {
			hit(out, at(b), 0, 0.12, random);
			if (b % bar === 0) hit(out, at(b), 1, 0.5, random);
			else if (b % 2 === 1 || (bar === 3 && b % 1 === 0)) hit(out, at(b), 0.2, 0.35, random);
		}
	return out;
}

export interface Sung {
	/** Seconds. */
	start: number;
	end: number;
	pitch: number;
	/** Semitones each way, five and a half times a second. */
	vibrato?: number;
	/** Semitones below that it starts from, reaching the pitch after `slideTime` seconds. */
	slide?: number;
	slideTime?: number;
}

/** A voice of sorts: harmonics under two vowel peaks, soft starts, and breath between the notes. */
export function sing(
	notes: readonly Sung[],
	seconds: number,
	{ breath = 0.004, seed = 3 } = {}
): Float32Array<ArrayBuffer> {
	const random = noise(seed);
	const out = silence(seconds);
	for (let i = 0; i < out.length; i++) out[i] = breath * random();
	const vowel = (hz: number) =>
		Math.exp(-(((hz - 650) / 350) ** 2)) + 0.5 * Math.exp(-(((hz - 1300) / 500) ** 2)) + 0.08;
	for (const n of notes) {
		const length = n.end - n.start;
		let phase = 0;
		for (let i = 0; i < length * RATE; i++) {
			const t = i / RATE;
			const under = (n.slide ?? 0) * Math.max(0, 1 - t / (n.slideTime ?? 0.08));
			const swing = (n.vibrato ?? 0) * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t / 0.2);
			const hz = 440 * 2 ** ((n.pitch - under + swing - 69) / 12);
			phase += hz / RATE;
			const envelope = 0.2 * Math.min(1, t / 0.03, (length - t) / 0.03);
			let y = 0;
			for (let h = 1; h * hz < 5000; h++) y += vowel(h * hz) * Math.sin(2 * Math.PI * h * phase);
			out[Math.round(n.start * RATE) + i] += envelope * y;
		}
	}
	return out;
}
