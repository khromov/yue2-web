// A sound longer than the network's window: windows that overlap, blended over the overlaps.

/** Of the window, shared with the next one at least. */
const OVERLAP = 0.25;

/**
 * Where the windows start. They cover the sound evenly, the first from its start and the last to
 * its end, so that each is full of music; a sound shorter than the window lies in its middle.
 */
export function planWindows(length: number, segment: number): number[] {
	if (length <= 0) return [];
	if (length <= segment) return [0 - Math.floor((segment - length) / 2)];
	const stride = Math.floor(segment * (1 - OVERLAP));
	const steps = Math.ceil((length - segment) / stride);
	return Array.from({ length: steps + 1 }, (_, i) => Math.round((i * (length - segment)) / steps));
}

export type Emit = (signal: number, block: Float32Array) => void;

/**
 * Adds up overlapping windows of several signals and gives out what no later window touches, so
 * that only one window of each is held however long the sound is.
 */
export class OverlapAdd {
	private readonly sums: Float32Array[];
	private readonly weight: Float32Array;
	private readonly ramp: Float32Array;
	/** The sample the sums start at. */
	private at: number | null = null;

	/** `length`: of the sound; nothing outside of it is given out. */
	constructor(
		signals: number,
		private readonly segment: number,
		private readonly length: number,
		private readonly emit: Emit
	) {
		this.sums = Array.from({ length: signals }, () => new Float32Array(segment));
		this.weight = new Float32Array(segment);
		// a triangle: the middle of a window, where the network knows most, counts most
		this.ramp = Float32Array.from(
			{ length: segment },
			(_, i) => Math.min(i + 1, segment - i) / Math.ceil(segment / 2)
		);
	}

	/** The next window starts at `start`: gives out all before it. Windows come in order. */
	begin(start: number): void {
		if (this.at !== null) this.giveOut(start);
		this.at = start;
		for (let i = 0; i < this.segment; i++) this.weight[i] += this.ramp[i];
	}

	/** One signal's samples of the window begun last; those never added are silence. */
	add(signal: number, samples: Float32Array): void {
		const sum = this.sums[signal];
		for (let i = 0; i < this.segment; i++) sum[i] += samples[i] * this.ramp[i];
	}

	finish(): void {
		if (this.at !== null) this.giveOut(this.at + this.segment);
		this.at = null;
	}

	private giveOut(until: number): void {
		const { segment, weight } = this;
		const at = this.at ?? 0;
		const done = Math.min(segment, until - at);
		const from = Math.max(0, -at);
		const to = Math.min(done, this.length - at);
		this.sums.forEach((sum, s) => {
			if (to > from) {
				const block = sum.slice(from, to);
				for (let i = 0; i < block.length; i++) block[i] /= weight[from + i];
				this.emit(s, block);
			}
			sum.copyWithin(0, done);
			sum.fill(0, segment - done);
		});
		weight.copyWithin(0, done);
		weight.fill(0, segment - done);
	}
}
