// How much of each of the twelve pitch classes sounds, moment by moment: enough to follow chords
// and to name a key. Only the peaks of the spectrum count, each at its own frequency, so that
// drums and breath leave little and low notes land in the right place.

import { eachSpectrum, frameCount } from './fft';

export const CHROMA_RATE = 12000;
const SIZE = 4096;
const HOP = 512;
const LOWEST = 60;
const HIGHEST = 2200;
/** A peak this far below the loudest of the sound is left out, as a factor. */
const FLOOR = 1e-3;

export interface Chroma {
	/** Twelve values a frame, C first, each 0 and up. */
	data: Float32Array;
	frames: number;
	/** Frame i is centred on i / rate seconds. */
	rate: number;
	/** How far the sound is tuned from A = 440 Hz, in semitones, -0.5..0.5. Taken off already. */
	tuning: number;
}

/** The chroma of a sound of one channel at CHROMA_RATE. */
export function chromaOf(signal: Float32Array): Chroma {
	const frames = frameCount(signal.length, HOP);
	// Peaks first, pitch classes after: the tuning is known only at the end
	const pitches: number[] = [];
	const weights: number[] = [];
	const ends = new Uint32Array(frames);
	const lo = Math.max(2, Math.floor((LOWEST * SIZE) / CHROMA_RATE));
	const hi = Math.min(SIZE / 2 - 2, Math.ceil((HIGHEST * SIZE) / CHROMA_RATE));
	let loudest = 0;
	eachSpectrum(signal, { size: SIZE, hop: HOP }, (m, f) => {
		for (let k = lo; k <= hi; k++) {
			if (m[k] <= m[k - 1] || m[k] < m[k + 1] || m[k] < 1e-6) continue;
			if (m[k] < m[k - 2] || m[k] < m[k + 2]) continue;
			// The top of a parabola through the logs: exact enough to tell semitones at 60 Hz
			const a = Math.log(m[k - 1] + 1e-12);
			const b = Math.log(m[k]);
			const c = Math.log(m[k + 1] + 1e-12);
			const bin = k + (0.5 * (a - c)) / (a - 2 * b + c);
			pitches.push(69 + 12 * Math.log2((bin * CHROMA_RATE) / SIZE / 440));
			weights.push(m[k]);
			if (m[k] > loudest) loudest = m[k];
		}
		ends[f] = pitches.length;
	});
	let re = 0;
	let im = 0;
	for (let i = 0; i < pitches.length; i++) {
		// Square roots: the quieter notes of a chord count next to the loudest
		weights[i] = weights[i] < loudest * FLOOR ? 0 : Math.sqrt(weights[i] / loudest);
		if (pitches[i] < 45) continue;
		re += weights[i] * Math.cos(2 * Math.PI * pitches[i]);
		im += weights[i] * Math.sin(2 * Math.PI * pitches[i]);
	}
	const tuning = re === 0 && im === 0 ? 0 : Math.atan2(im, re) / (2 * Math.PI);
	const data = new Float32Array(frames * 12);
	for (let f = 0, i = 0; f < frames; f++) {
		for (; i < ends[f]; i++) {
			const pitch = pitches[i] - tuning;
			const near = Math.round(pitch);
			const off = pitch - near;
			// Between two semitones it is neither's
			data[f * 12 + (((near % 12) + 12) % 12)] += weights[i] * Math.max(0, 1 - 4 * off * off);
		}
	}
	return { data, frames, rate: CHROMA_RATE / HOP, tuning };
}

/** The mean chroma from one time to another, in seconds; outside the sound is silence. */
export function chromaBetween(chroma: Chroma, from: number, to: number): Float64Array {
	const out = new Float64Array(12);
	if (to <= from) return out;
	// Frame f stands for the time from f - 0.5 to f + 0.5: a border inside one splits it
	const lo = Math.max(0, from * chroma.rate + 0.5);
	const hi = Math.min(chroma.frames, to * chroma.rate + 0.5);
	for (let f = Math.floor(lo); f < hi; f++) {
		const share = Math.min(hi, f + 1) - Math.max(lo, f);
		for (let c = 0; c < 12; c++) out[c] += chroma.data[f * 12 + c] * share;
	}
	for (let c = 0; c < 12; c++) out[c] /= (to - from) * chroma.rate;
	return out;
}
