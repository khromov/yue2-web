// The master's limiter: nothing under the ceiling is touched, not by a bit. A peak above it is
// turned down by exactly what it is too loud, over the 5 ms before it, and let go again over about
// a tenth of a second. The same code runs live (limiter.worklet.ts) and in a mixdown.

/** -0.3 dBFS */
export const CEILING = 10 ** (-0.3 / 20);
/** Frames it looks ahead, and so how late its output is: 5 ms. */
export const LOOK_AHEAD = 240;
/** Per frame: 63 % of the way back in 60 ms. */
const RELEASE = 1 - Math.exp(-1 / (0.06 * 48000));
/** Close enough to untouched to stop (0.001 dB): from there the samples are the same again. */
const DONE = 0.0001;

export interface LimiterReport {
	/** The most it turned anything down, dB, 0 if it never did. */
	reduction: number;
	/** Seconds it was at work. */
	seconds: number;
	/** The loudest sample that came in, linear. */
	peak: number;
}

/** What the limiter did, for doing the same to something else: gains from a frame on, else 1. */
export interface GainCurve {
	parts: { from: number; gains: Float32Array }[];
}

export class Limiter {
	private readonly delay: Float32Array[];
	/** 1 - the gain each of the last LOOK_AHEAD + 1 frames asks for, after the release. */
	private readonly asked = new Float64Array(LOOK_AHEAD + 1);
	private sum = 0;
	/** How many of `asked` are above 0. */
	private busy = 0;
	/** Lowest gains needed among the frames ahead: frame numbers, falling need first. */
	private readonly ahead: { n: number; cut: number }[] = [];
	private held = 0;
	private n = 0;
	readonly report: LimiterReport = { reduction: 0, seconds: 0, peak: 0 };

	constructor(
		channels: number,
		private readonly rate = 48000
	) {
		this.delay = Array.from({ length: channels }, () => new Float32Array(LOOK_AHEAD));
	}

	/**
	 * Limits a block in place; what comes out is LOOK_AHEAD frames late. `gains`, if given, gets the
	 * gain each frame that comes out had. Returns the lowest of them.
	 */
	process(channels: Float32Array[], gains?: Float32Array): number {
		const frames = channels[0].length;
		const { delay, asked, ahead } = this;
		let lowest = 1;
		let worked = 0;
		for (let i = 0; i < frames; i++, this.n++) {
			let peak = 0;
			for (let c = 0; c < channels.length; c++) {
				const x = channels[c][i];
				// a sample that is no number would stay in the sums for good
				if (!(Math.abs(x) < Infinity)) channels[c][i] = 0;
				else if (x > peak) peak = x;
				else if (-x > peak) peak = -x;
			}
			if (peak > this.report.peak) this.report.peak = peak;

			// The most any of the frames in the window needs to come down
			const cut = peak > CEILING ? 1 - CEILING / peak : 0;
			if (cut > 0) {
				while (ahead.length && ahead[ahead.length - 1].cut <= cut) ahead.pop();
				ahead.push({ n: this.n, cut });
			}
			if (ahead.length && ahead[0].n < this.n - LOOK_AHEAD) ahead.shift();
			const need = ahead.length ? ahead[0].cut : 0;
			this.held = Math.max(need, this.held - this.held * RELEASE);
			if (this.held < DONE) this.held = 0;

			// Their mean over the window comes down as a ramp and is there in time
			const at = this.n % (LOOK_AHEAD + 1);
			const old = asked[at];
			if (old !== this.held) {
				this.busy += (this.held > 0 ? 1 : 0) - (old > 0 ? 1 : 0);
				this.sum = this.busy ? this.sum + this.held - old : 0;
				asked[at] = this.held;
			}
			const gain = this.busy ? 1 - this.sum / (LOOK_AHEAD + 1) : 1;
			if (gain < 1) {
				worked++;
				if (gain < lowest) lowest = gain;
			}
			if (gains) gains[i] = gain;
			const slot = this.n % LOOK_AHEAD;
			for (let c = 0; c < channels.length; c++) {
				const x = channels[c][i];
				channels[c][i] = gain < 1 ? delay[c][slot] * gain : delay[c][slot];
				delay[c][slot] = x;
			}
		}
		this.report.seconds += worked / this.rate;
		if (lowest < 1)
			this.report.reduction = Math.max(this.report.reduction, -20 * Math.log10(lowest));
		return lowest;
	}
}

/** Limits a whole recording in place, on time. `curve` is null if nothing was too loud. */
export function limit(channels: Float32Array[]): {
	report: LimiterReport;
	curve: GainCurve | null;
} {
	const limiter = new Limiter(channels.length);
	const frames = channels[0].length;
	const curve: GainCurve = { parts: [] };
	const SIZE = 4800;
	const gains = new Float32Array(SIZE);
	let worked = 0;
	const block = channels.map(() => new Float32Array(SIZE));
	for (let at = 0; at < frames + LOOK_AHEAD; at += SIZE) {
		block.forEach((b, c) => {
			b.fill(0);
			if (at < frames) b.set(channels[c].subarray(at, at + SIZE));
		});
		const lowest = limiter.process(block, gains);
		// what came out belongs LOOK_AHEAD frames earlier
		const to = at - LOOK_AHEAD;
		const skip = Math.max(0, -to);
		const n = Math.min(SIZE, frames - to);
		block.forEach((b, c) => channels[c].set(b.subarray(skip, n), to + skip));
		if (lowest === 1) continue;
		const own = gains.slice(skip, n);
		curve.parts.push({ from: to + skip, gains: own });
		for (const g of own) if (g < 1) worked++;
	}
	// its own count has the silence in it that was put before and after
	const report = { ...limiter.report, seconds: worked / 48000 };
	return { report, curve: curve.parts.length ? curve : null };
}

/** Turns a part of the mix down as the mix was: the parts still add up to it. */
export function applyCurve(channels: Float32Array[], curve: GainCurve | null) {
	for (const { from, gains } of curve?.parts ?? [])
		for (const ch of channels) for (let i = 0; i < gains.length; i++) ch[from + i] *= gains[i];
}
