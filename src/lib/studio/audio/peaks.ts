// The outline of a sound for drawing it at any zoom: the lowest and highest sample of every 256
// frames, then of ever longer stretches, so that a view never looks at more than a few per pixel.
// Plain data: it can be stored and sent between threads.

import { CancelledError } from '../../yue2/cancelled';
import type { SampleSource } from './sound';

/** Frames of the finest level: closer than this a view reads the samples (`outline`). */
export const FINEST = 256;
/** Each level's stretches are this many of the one below. */
const STEP = 4;
/** Below this many stretches there is no coarser level. */
const COARSEST = 64;

export interface Peaks {
	/** Frames of the sound. */
	frames: number;
	/** Finest first: lowest and highest sample in turn, of FINEST * 4^level frames each. */
	levels: Float32Array[];
}

/** Collects peaks from samples as they come: a file read piece by piece, a recording. */
export class PeakBuilder {
	private data = new Float32Array(1024);
	private frames = 0;
	private low = 0;
	private high = 0;

	/** The next samples, any number of them. All channels go into one outline. */
	add(channels: readonly Float32Array[]) {
		const n = channels[0]?.length ?? 0;
		for (let i = 0; i < n;) {
			const inside = this.frames % FINEST;
			if (!inside) [this.low, this.high] = [Infinity, -Infinity];
			const end = Math.min(n, i + FINEST - inside);
			for (const ch of channels) {
				for (let k = i; k < end; k++) {
					const x = ch[k];
					if (x < this.low) this.low = x;
					if (x > this.high) this.high = x;
				}
			}
			this.frames += end - i;
			i = end;
			this.keep();
		}
	}

	private keep() {
		const at = 2 * (Math.ceil(this.frames / FINEST) - 1);
		if (at + 2 > this.data.length) {
			const more = new Float32Array(this.data.length * 2);
			more.set(this.data);
			this.data = more;
		}
		// samples that are no numbers leave the stretch empty: silence
		this.data[at] = this.low <= this.high ? this.low : 0;
		this.data[at + 1] = this.low <= this.high ? this.high : 0;
	}

	/** What there is so far. */
	peaks(): Peaks {
		const levels = [this.data.slice(0, 2 * Math.ceil(this.frames / FINEST))];
		while (levels[levels.length - 1].length > 2 * COARSEST)
			levels.push(coarser(levels[levels.length - 1]));
		return { frames: this.frames, levels };
	}
}

function coarser(fine: Float32Array): Float32Array<ArrayBuffer> {
	const bins = fine.length / 2;
	const out = new Float32Array(2 * Math.ceil(bins / STEP));
	for (let b = 0; b < out.length / 2; b++) spanOf(fine, b * STEP, (b + 1) * STEP, out, b);
	return out;
}

/** The lowest and highest of stretches [from, to), as entry `at` of `out`. */
function spanOf(data: Float32Array, from: number, to: number, out: Float32Array, at: number) {
	let low = Infinity;
	let high = -Infinity;
	for (let i = from * 2; i < Math.min(to * 2, data.length); i += 2) {
		if (data[i] < low) low = data[i];
		if (data[i + 1] > high) high = data[i + 1];
	}
	out[at * 2] = low <= high ? low : 0;
	out[at * 2 + 1] = low <= high ? high : 0;
}

/** Reads a sound through, a few seconds at a time. `rate` as SampleSource has it. */
export async function readPeaks(
	source: SampleSource,
	assetId: string,
	frames: number,
	o: { rate?: number; signal?: AbortSignal; onProgress?(fraction: number): void } = {}
): Promise<Peaks> {
	const SIZE = 10 * 48000;
	const builder = new PeakBuilder();
	for (let at = 0; at < frames; at += SIZE) {
		const n = Math.min(SIZE, frames - at);
		const got = await source.read(assetId, at, n, o.rate ?? 1);
		if (o.signal?.aborted) throw new CancelledError();
		builder.add(got.map((ch) => (ch.length === n ? ch : padded(ch, n))));
		o.onProgress?.((at + n) / frames);
	}
	return builder.peaks();
}

function padded(ch: Float32Array, frames: number): Float32Array {
	const out = new Float32Array(frames);
	out.set(ch.subarray(0, frames));
	return out;
}

/**
 * What to draw of frames [from, to) in `columns` columns: lowest and highest sample of each in
 * turn, nothing (0, 0) outside the sound. A column is never narrower than the finest stretch.
 */
export function peakColumns(p: Peaks, from: number, to: number, columns: number): Float32Array {
	const out = new Float32Array(2 * Math.max(0, columns));
	const width = (to - from) / columns;
	let level = 0;
	while (level + 1 < p.levels.length && FINEST * STEP ** (level + 1) <= width) level++;
	const data = p.levels[level];
	const size = FINEST * STEP ** level;
	for (let c = 0; c < columns; c++) {
		const a = from + c * width;
		const b = a + width;
		if (b <= 0 || a >= p.frames) continue;
		const first = Math.max(0, Math.floor(a / size));
		// a stretch belongs to the column most of it is in, or the edges would be drawn twice
		const last = Math.max(first + 1, Math.round(b / size));
		spanOf(data, width >= size ? Math.max(0, Math.round(a / size)) : first, last, out, c);
	}
	return out;
}

/** The same from the samples of the view themselves, for a zoom closer than the finest level. */
export function outline(channels: readonly Float32Array[], columns: number): Float32Array {
	const out = new Float32Array(2 * Math.max(0, columns));
	const n = channels[0]?.length ?? 0;
	if (!n) return out;
	for (let c = 0; c < columns; c++) {
		const a = Math.floor((c * n) / columns);
		const b = Math.max(a + 1, Math.floor(((c + 1) * n) / columns));
		let low = Infinity;
		let high = -Infinity;
		for (const ch of channels) {
			for (let i = a; i < b; i++) {
				if (ch[i] < low) low = ch[i];
				if (ch[i] > high) high = ch[i];
			}
		}
		out[2 * c] = low <= high ? low : 0;
		out[2 * c + 1] = low <= high ? high : 0;
	}
	return out;
}
