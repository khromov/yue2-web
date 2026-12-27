// The pitch of a voice, or of an instrument playing one note at a time, sixty times a second: by
// SwiftF0 (MIT; static/studio/swift-f0/), a network of 135 KB, on the CPU: this device's, or a
// server's. What the track means in notes is the business of notes.ts.

import type * as OrtNs from 'onnxruntime-web/wasm';
import { resample } from './resample';

/** The rate a finder takes its one channel at. */
export const PITCH_RATE = 16000;

export interface PitchTrack {
	/** MIDI note numbers with fractions: 69 is 440 Hz. */
	pitch: Float32Array;
	/** 0..1; from 0.5 on something has a pitch. */
	confidence: Float32Array;
	/** dB below full scale. */
	loudness: Float32Array;
	/** Frames a second; frame i is centred on i / rate seconds. */
	rate: number;
}

/** From one channel at PITCH_RATE. `range` 'low' reaches an octave further down. */
export type PitchFinder = (
	signal: Float32Array,
	range: PitchRange,
	onProgress?: (fraction: number) => void
) => Promise<PitchTrack>;

/** normal: 47 to 2094 Hz. low: half of that, for basses, at half as many frames a second. */
export type PitchRange = 'normal' | 'low';

const HOP = 256;
const LOWEST = 46.875;
const HIGHEST = 2093.75;
/** Frames that one run gives, and those it needs around them to give the same as one long run. */
const RUN = 512;
const AROUND = 12;
/** Peaks under this are silence: the network was never shown any and answers with nonsense. */
const SILENCE = 1e-3;
/** The network is less sure of very quiet sounds: the loudest sample is brought to this. */
const PEAK = 0.5;

/** What the network says of a sound: how high it is, and how sure it is of that, for every HOP. */
type Network = (audio: Float32Array) => Promise<{ hz: Float32Array; sure: Float32Array }>;

/** The finder on a loaded model. */
export function swiftF0(ort: typeof OrtNs, session: OrtNs.InferenceSession): PitchFinder {
	const scalar = (x: number) => new ort.Tensor('float32', Float32Array.of(x), []);
	return finderOn(async (audio) => {
		const feeds = {
			audio: new ort.Tensor('float32', audio, [1, audio.length]),
			fmin: scalar(LOWEST),
			fmax: scalar(HIGHEST)
		};
		const { pitch, confidence } = await session.run(feeds);
		return { hz: pitch.data as Float32Array, sure: confidence.data as Float32Array };
	}, RUN);
}

/** The finder on a network that is somewhere else, and takes sounds of so many seconds and a little more. */
export const distantFinder = (network: Network, seconds: number): PitchFinder =>
	finderOn(network, Math.max(1, Math.floor((seconds * PITCH_RATE) / HOP)));

/** `most`: frames of one run. */
function finderOn(run: Network, most: number): PitchFinder {
	return async (signal, range, onProgress) => {
		// Every second sample dropped, a bass sounds an octave higher to the network
		const low = range === 'low';
		const input = level(low ? resample(signal, PITCH_RATE, PITCH_RATE / 2) : signal);
		const frames = Math.floor(input.samples.length / HOP);
		const track = emptyTrack(frames, (PITCH_RATE / HOP) * (low ? 0.5 : 1));
		for (let from = 0; from < frames; from += most) {
			const to = Math.min(frames, from + most);
			const first = Math.max(0, from - AROUND);
			const { hz, sure } = await run(input.samples.slice(first * HOP, (to + AROUND) * HOP));
			for (let f = from; f < to; f++) {
				const at = f - first;
				track.pitch[f] = 69 + 12 * Math.log2(hz[at] / 440) - (low ? 12 : 0);
				track.confidence[f] = sure[at];
			}
			onProgress?.(to / frames);
		}
		return withLoudness(track, input.samples, input.gain);
	};
}

export function emptyTrack(frames: number, rate: number): PitchTrack {
	return {
		pitch: new Float32Array(frames),
		confidence: new Float32Array(frames),
		loudness: new Float32Array(frames).fill(-140),
		rate
	};
}

function level(signal: Float32Array): { samples: Float32Array; gain: number } {
	let peak = 0;
	for (const x of signal) peak = Math.max(peak, Math.abs(x));
	const gain = peak > SILENCE / 10 ? PEAK / peak : 1;
	return { samples: gain === 1 ? signal : signal.map((x) => x * gain), gain };
}

/** Measures the loudness around every frame, and takes the confidence from the silent ones. */
export function withLoudness(track: PitchTrack, signal: Float32Array, gain: number): PitchTrack {
	const frames = track.pitch.length;
	const hop = Math.floor(signal.length / Math.max(1, frames));
	for (let f = 0; f < frames; f++) {
		let power = 0;
		let peak = 0;
		for (let i = Math.max(0, (f - 1) * hop); i < Math.min(signal.length, (f + 1) * hop); i++) {
			power += signal[i] * signal[i];
			peak = Math.max(peak, Math.abs(signal[i]));
		}
		if (peak < SILENCE) track.confidence[f] = 0;
		track.loudness[f] = 10 * Math.log10(power / (2 * hop) / gain ** 2 + 1e-14);
	}
	return track;
}
