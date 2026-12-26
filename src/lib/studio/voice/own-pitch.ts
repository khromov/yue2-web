// How high a voice speaks by itself, for one that doesn't tell: found in its sound by the network that
// writes down the notes of a recording (analysis/pitch.ts).

import { PITCH_RATE, type PitchFinder } from '../analysis/pitch';
import { resample } from '../analysis/resample';

/** Surer than this it has a pitch: speech has less of one than singing. */
const SURE = 0.25;
/** The finder leaves out what doesn't fill its last frame. */
const AFTER = 0.1;

/** MIDI, NaN where it has none; one value every `hop` seconds, each for the time up to the next. */
export async function ownPitchOf(
	find: PitchFinder,
	audio: Float32Array,
	rate: number,
	hop: number
): Promise<Float32Array> {
	const longer = new Float32Array(audio.length + Math.round(AFTER * rate));
	longer.set(audio);
	const {
		pitch,
		confidence,
		rate: frames
	} = await find(resample(longer, rate, PITCH_RATE), 'normal');
	return Float32Array.from({ length: Math.ceil(audio.length / rate / hop) }, (_, i) => {
		const f = Math.min(pitch.length - 1, Math.round((i + 0.5) * hop * frames));
		return confidence[f] > SURE ? pitch[f] : NaN;
	});
}
