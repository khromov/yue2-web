// The pitch finder of ?mock: no network and no runtime to download, only arithmetic (the squared
// difference between a sound and itself a moment later, as in YIN). It hears a clean single tone,
// which is all the stand-in engine makes; it is no substitute for SwiftF0 on a voice.

import { emptyTrack, PITCH_RATE, withLoudness, type PitchFinder } from './pitch';

const HOP = 256;
const WINDOW = 512;
const HIGHEST = 1000;

export const plainFinder: PitchFinder = async (signal, range, onProgress) => {
	const frames = Math.floor(signal.length / HOP);
	const track = emptyTrack(frames, PITCH_RATE / HOP);
	const longest = Math.ceil(PITCH_RATE / (range === 'low' ? 35 : 70));
	const shortest = Math.floor(PITCH_RATE / HIGHEST);
	const difference = new Float64Array(longest + 2);
	for (let f = 0; f < frames; f++) {
		const from = f * HOP - ((WINDOW + longest) >> 1);
		const at = (i: number) => signal[from + i] ?? 0;
		let sum = 0;
		for (let lag = 1; lag <= longest + 1; lag++) {
			let d = 0;
			for (let i = 0; i < WINDOW; i++) d += (at(i) - at(i + lag)) ** 2;
			sum += d;
			difference[lag] = sum > 0 ? (d * lag) / sum : 1;
		}
		// The first dip deep enough, or the deepest: a longer one is an octave below
		let best = shortest;
		for (let lag = shortest; lag <= longest; lag++) {
			if (difference[lag] < difference[best]) best = lag;
			if (difference[best] < 0.1 && difference[lag + 1] > difference[lag]) break;
		}
		const [a, b, c] = [difference[best - 1], difference[best], difference[best + 1]];
		const bend = a - 2 * b + c;
		const lag = best + (bend > 0 ? (0.5 * (a - c)) / bend : 0);
		track.pitch[f] = 69 + 12 * Math.log2(PITCH_RATE / lag / 440);
		// 0.2 is where a tone stops being one
		track.confidence[f] = Math.min(0.99, Math.max(0.01, 1 - 2.5 * b));
		if (f % 256 === 0) onProgress?.(f / frames);
	}
	return withLoudness(track, signal, 1);
};
