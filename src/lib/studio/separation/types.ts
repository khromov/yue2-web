// What a splitter is, whoever does the work: a network in this browser (splitter.ts), or a server
// (engine/remote.ts). Types alone, so that naming one loads nothing.

import type { SplitterId } from './catalog';
import type { Stem } from './separate';

export type { Stem };

export interface SplitProgress {
	/** Fetching the model's file (once; kept for the next time), readying it, splitting. */
	stage: 'download' | 'load' | 'split';
	/** Bytes for the download, windows for the split. */
	done: number;
	total: number;
}

export interface SplitJob {
	/**
	 * Planar stereo at 48 kHz: all of the left channel, then all of the right. It is read when its
	 * turn comes and left as it was. A short stretch of a song splits as it would within the song
	 * only if the networks hear what is around it: give 2 to 4 s more on both sides and cut them off
	 * the stems.
	 */
	audio: Float32Array;
	model: SplitterId;
	onProgress?: (p: SplitProgress) => void;
	signal?: AbortSignal;
}

export interface Splitter {
	/** The next split is a server's work: this device's GPU has nothing to do with it. */
	readonly away?: boolean;
	/**
	 * The model's stems, in the order the catalog lists them. Each is as long as the mix and starts
	 * where it does, and together they add up to it. Splits run one at a time, in the order asked.
	 * Rejects with CancelledError as soon as the signal fires, and then holds nothing on the GPU.
	 */
	split(job: SplitJob): Promise<{ stems: Stem[] }>;
	/**
	 * Ends the worker, once the splits asked for so far are done, and gives the GPU's memory back:
	 * the model stays loaded between splits until then. The next split loads it again.
	 */
	release(): Promise<void>;
}
