// How much of the line it was given a part made alone plays. The splitter only tells which
// instrument there is: a voice that hums, or an instrument it takes for one, has all of the energy
// and none of the tune.
//
// Measured on takes of the 4.6B, by SwiftF0 and the fit each was given: voices that sing the words
// have 0.47 to 0.94 of their notes, two that didn't 0.28 and 0.30; basses 0.77 to 0.93, guitars 0.61
// to 0.82, pianos 0.44 to 0.71 (they play more than one note at a time). By chance it is 0.12.

import { secondsPerBeat, type Fit, type Note, type StemKind } from '../model';
import type { PitchTrack } from '../analysis/pitch';
import { beatSeconds } from './songs';

/** From this confidence on the finder has heard a pitch. */
const PITCHED = 0.5;
/** Semitones a note may be off and still be the one written. */
const OFF = 0.7;

/** Up to here it is another tune, or none; from there on it is the one that was written. */
const ANOTHER = 0.3;
const WRITTEN = 0.6;

/** The range of the pitch finder that suits an instrument. */
export const pitchRange = (kind: StemKind) => (kind === 'bass' ? 'low' : 'normal');

/**
 * 0..1: the part of the written notes' time in which their pitch is heard, in any octave (a voice
 * sings an octave under what is written). `notes` in beats of the sound's song. null: there is no
 * line to hear.
 */
export function heardShare(
	track: PitchTrack,
	notes: readonly Note[],
	fit: Fit,
	tempo: number
): number | null {
	const { pitch, confidence, rate } = track;
	const beat = secondsPerBeat(tempo) * fit.rate;
	let heard = 0;
	let all = 0;
	for (const n of notes) {
		const start = beatSeconds(fit, n.start, tempo);
		const from = Math.ceil(start * rate);
		const to = Math.max(from + 1, Math.floor((start + n.length * beat) * rate));
		let right = 0;
		for (let f = Math.max(0, from); f < Math.min(to, pitch.length); f++) {
			const off = (((pitch[f] - n.pitch) % 12) + 12) % 12;
			if (confidence[f] >= PITCHED && Math.min(off, 12 - off) <= OFF) right++;
		}
		heard += (right / (to - from)) * n.length;
		all += n.length;
	}
	return all > 0 ? heard / all : null;
}

/** 0..1: whether what was heard is the written line. */
export const isLine = (heard: number): number =>
	Math.min(1, Math.max(0, (heard - ANOTHER) / (WRITTEN - ANOTHER)));
