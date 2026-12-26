// The model may not end before the last bar is over (lengthFor). A song that has died away by then
// sometimes begins another one in what is left (two of ten takes of the starter song), and the bar line
// cuts that off: a swell out of nothing, the last thing that is heard. It is silenced here.

import { SAMPLE_RATE } from '../../yue2/constants';

const STEP = SAMPLE_RATE / 100;
/** -70 dB: nobody hears a song go on below it. */
const SILENT = 10 ** (-70 / 10);
/** Silence that long is no rest before a last chord. */
const OVER = 1;
/** And a last chord comes sooner before the end than that. */
const LATE = 1;

/**
 * Silences, in place, what begins less than a second before the song's end (`end`, seconds into its
 * planar stereo sound) after a second or more of silence. The sample it begins at; null: nothing does.
 */
export function silenceNewStart(planar: Float32Array, end: number): number | null {
	const n = planar.length / 2;
	const loud = (step: number) => {
		let sum = 0;
		for (let i = step * STEP; i < (step + 1) * STEP; i++)
			sum += planar[i] ** 2 + planar[n + i] ** 2;
		return sum / (2 * STEP) > SILENT;
	};
	const first = Math.max(0, Math.round((end - LATE) * 100));
	const steps = Math.floor(n / STEP);
	let quiet = 0;
	while (quiet < first && !loud(first - 1 - quiet)) quiet++;
	for (let step = first; step < steps; step++) {
		if (!loud(step)) {
			quiet++;
			continue;
		}
		if (quiet < OVER * 100) {
			quiet = 0;
			continue;
		}
		// no fade: there is next to nothing before it
		const from = step * STEP;
		planar.fill(0, from, n);
		planar.fill(0, n + from);
		return from;
	}
	return null;
}
