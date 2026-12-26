// What a waveform shows: which columns, how high, and the part of a long clip worth drawing.

import { dbToGain } from '../../audio/sound';
import { FINEST, outline, peakColumns, type Peaks } from '../../audio/peaks';

/** Samples of the sound for a view closer than the peaks go; `from` is the first one's frame. */
export interface Samples {
	from: number;
	channels: readonly Float32Array[];
}

/** From this few frames a column on, a view asks for the samples themselves. */
export const wantsSamples = (from: number, to: number, columns: number) =>
	columns > 0 && (to - from) / columns < FINEST;

/** Lowest and highest of each column of frames [from, to), from the samples when they cover it. */
export function waveColumns(
	peaks: Peaks,
	from: number,
	to: number,
	columns: number,
	samples?: Samples | null
): Float32Array {
	if (samples && wantsSamples(from, to, columns)) {
		const n = samples.channels[0]?.length ?? 0;
		const [a, b] = [Math.floor(from) - samples.from, Math.ceil(to) - samples.from];
		// past the sound's end there is nothing to have
		if (a >= 0 && (b <= n || samples.from + n >= peaks.frames) && n > a) {
			const inside = Math.min(1, (n - a) / (b - a));
			const filled = Math.max(1, Math.round(columns * inside));
			const out = new Float32Array(columns * 2);
			out.set(
				outline(
					samples.channels.map((ch) => ch.subarray(a, Math.min(b, n))),
					filled
				).subarray(0, columns * 2)
			);
			return out;
		}
	}
	return peakColumns(peaks, from, to, columns);
}

/**
 * Top and height of every column in a picture `height` high, in turn: the middle is silence, and a
 * silent column still has a line, so that quiet is told from missing. Louder than full scale stays
 * inside.
 */
export function columnBoxes(columns: Float32Array, height: number, gain = 1): Float32Array {
	const out = new Float32Array(columns.length);
	const half = height / 2;
	for (let i = 0; i < columns.length; i += 2) {
		const high = Math.min(1, columns[i + 1] * gain);
		const low = Math.max(-1, columns[i] * gain);
		const top = half - high * half;
		const size = Math.max(1, (high - low) * half);
		out[i] = Math.min(height - size, Math.max(0, size === 1 ? half - 0.5 - high * half : top));
		out[i + 1] = size;
	}
	return out;
}

/**
 * The part of something `width` long at `left` that lies in the window, with `spare` on both sides:
 * what of a long clip to draw. In the units given; null when none of it shows.
 */
export function visiblePart(
	left: number,
	width: number,
	view: { left: number; width: number },
	spare = 200
): { offset: number; width: number } | null {
	const from = Math.max(left, view.left - spare);
	const to = Math.min(left + width, view.left + view.width + spare);
	return to > from ? { offset: from - left, width: to - from } : null;
}

/** A take's outline is drawn with its clip's gain, but never as nothing. */
export const waveGain = (db: number) => Math.max(0.05, dbToGain(db));
