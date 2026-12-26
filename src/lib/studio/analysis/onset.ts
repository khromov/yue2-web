// How strongly something begins at every moment of a sound: a hit, a pluck, a syllable. The beat
// finders measure this curve, and notes of one pitch are told apart by it.

import { eachSpectrum, frameCount } from './fft';

const RATE = 24000;
const SIZE = 1024;
const HOP = 128;
const BANDS = 40;
const LOWEST = 40;
const HIGHEST = 11000;
/** Frames back that a band is compared with (16 ms): less than most attacks take. */
const BACK = 3;
/** How far below the loudest a band may lie and still count, as a factor. */
const FLOOR = 1e-3;
/**
 * A window hears an attack before its middle reaches it: the curve peaks this much early, in
 * seconds, and that is taken off. Measured with a band playing (fit.spec.ts); a click in silence
 * peaks 4 ms earlier still, as nothing rings over its beginning.
 */
const EARLY = 0.002;

export const ONSET_RATE = RATE;

export interface OnsetCurve {
	/** 0 and up; 1 is a clear attack next to its surroundings. */
	strength: Float32Array;
	/** Strength i is at `start + i / rate` seconds. */
	start: number;
	/** Values a second. */
	rate: number;
	/** How loud it is at each of them, as an amplitude. */
	level: Float32Array;
}

/** The curve of a sound of one channel at ONSET_RATE. */
export function onsetCurve(signal: Float32Array): OnsetCurve {
	const frames = frameCount(signal.length, HOP);
	const { levels, level } = bandLevels(signal, frames);
	const rise = new Float32Array(frames);
	for (let f = BACK; f < frames; f++) {
		const now = f * BANDS;
		const before = (f - BACK) * BANDS;
		let sum = 0;
		for (let b = 0; b < BANDS; b++) {
			// Against the loudest neighbour too: a tone sliding or shaking into the next band is no
			// attack
			const was = Math.max(
				levels[before + b],
				b > 0 ? levels[before + b - 1] : 0,
				b < BANDS - 1 ? levels[before + b + 1] : 0
			);
			const up = levels[now + b] - was;
			if (up > 0) sum += up;
		}
		rise[f] = sum / BANDS;
	}
	return { strength: evenOut(rise), start: EARLY, rate: RATE / HOP, level };
}

/** Log levels of every band and frame, 0 at FLOOR of the loudest and below; and each frame's own. */
function bandLevels(
	signal: Float32Array,
	frames: number
): { levels: Float32Array; level: Float32Array } {
	const edges = new Float64Array(BANDS + 2);
	const mel = (hz: number) => Math.log(1 + hz / 700);
	for (let b = 0; b < edges.length; b++) {
		const m = mel(LOWEST) + ((mel(HIGHEST) - mel(LOWEST)) * b) / (BANDS + 1);
		edges[b] = ((Math.exp(m) - 1) * 700 * SIZE) / RATE;
	}
	const power = new Float32Array(frames * BANDS);
	const level = new Float32Array(frames);
	let loudest = 0;
	eachSpectrum(signal, { size: SIZE, hop: HOP }, (mags, f) => {
		let all = 0;
		for (let k = 1; k < mags.length; k++) all += mags[k] * mags[k];
		level[f] = Math.sqrt(all);
		for (let b = 0; b < BANDS; b++) {
			const [lo, mid, hi] = [edges[b], edges[b + 1], edges[b + 2]];
			let sum = 0;
			let weight = 0;
			for (let k = Math.max(1, Math.ceil(lo - 0.5)); k <= Math.floor(hi + 0.5); k++) {
				const w = Math.max(0.05, k < mid ? (k - lo) / (mid - lo) : (hi - k) / (hi - mid));
				sum += w * mags[k] * mags[k];
				weight += w;
			}
			const v = Math.sqrt(sum / weight);
			power[f * BANDS + b] = v;
			if (v > loudest) loudest = v;
		}
	});
	if (loudest > 0)
		for (let i = 0; i < power.length; i++) power[i] = Math.log1p(power[i] / (loudest * FLOOR));
	return { levels: power, level };
}

/** What stands out from the half second around it, quiet parts brought up to loud ones. */
function evenOut(rise: Float32Array): Float32Array {
	const rate = RATE / HOP;
	const near = Math.round(0.25 * rate);
	const wide = Math.round(2 * rate);
	const n = rise.length;
	const out = new Float32Array(n);
	const sums = new Float64Array(n + 1);
	for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + rise[i];
	for (let i = 0; i < n; i++) {
		const lo = Math.max(0, i - near);
		const hi = Math.min(n, i + near + 1);
		out[i] = Math.max(0, rise[i] - (1.2 * (sums[hi] - sums[lo])) / (hi - lo));
	}
	// The usual height of a peak: root mean cube-ish, so that a few hits a second set it
	const heights = new Float64Array(n + 1);
	for (let i = 0; i < n; i++) heights[i + 1] = heights[i] + out[i] * out[i];
	const overall = Math.sqrt(heights[n] / Math.max(1, n));
	if (overall === 0) return out;
	const scaled = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const lo = Math.max(0, i - wide);
		const hi = Math.min(n, i + wide + 1);
		const here = Math.sqrt((heights[hi] - heights[lo]) / (hi - lo));
		scaled[i] = Math.min(2, out[i] / (4 * Math.max(here, 0.5 * overall)));
	}
	return scaled;
}

export interface OnsetEvent {
	/** Seconds. */
	time: number;
	/** 0..1: how clearly. A hat on its own in the mix is as clear as a kick. */
	weight: number;
	/**
	 * How much it stands out as a beat does: its weight times the square root of the amplitude it
	 * adds, in no unit. In the probe's takes the beats had more of it than what lies between them.
	 */
	stress: number;
}

/** The peaks of a curve: what begins when, and how clearly. */
export function onsetEvents(curve: OnsetCurve, least = 0.15): OnsetEvent[] {
	const { strength: s, rate, start, level } = curve;
	const reach = Math.max(1, Math.round(0.03 * rate));
	const events: OnsetEvent[] = [];
	for (let i = 1; i < s.length - 1; i++) {
		if (s[i] < least || s[i] <= s[i - 1] || s[i] < s[i + 1]) continue;
		let top = true;
		for (let j = Math.max(0, i - reach); top && j <= Math.min(s.length - 1, i + reach); j++)
			if (s[j] > s[i]) top = false;
		if (!top) continue;
		const bend = s[i - 1] - 2 * s[i] + s[i + 1];
		const at = i + (bend === 0 ? 0 : (0.5 * (s[i - 1] - s[i + 1])) / bend);
		const weight = Math.min(1, s[i]);
		events.push({
			time: start + at / rate,
			weight,
			stress: weight * Math.sqrt(added(level, i))
		});
	}
	return events;
}

/** How much louder it gets around a frame, within 27 ms before and after. */
function added(level: Float32Array, at: number): number {
	let [before, after] = [Infinity, 0];
	for (let i = Math.max(0, at - 5); i <= at; i++) before = Math.min(before, level[i]);
	for (let i = at; i <= Math.min(level.length - 1, at + 5); i++) after = Math.max(after, level[i]);
	return Math.max(0, after - before);
}
