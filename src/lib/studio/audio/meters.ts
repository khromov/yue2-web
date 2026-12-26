// Levels for the eye: peak and loudness (RMS) of a track or the master.

import { gainToDb } from './sound';

/** Linear, 1 is full scale. */
export interface Level {
	/** The loudest sample. */
	peak: number;
	rms: number;
}

export const NO_LEVEL: Level = { peak: 0, rms: 0 };

/** The level of a stretch of samples: the louder side's peak, the RMS over all of them. */
export function levelOf(channels: readonly Float32Array[]): Level {
	let peak = 0;
	let sum = 0;
	let count = 0;
	for (const ch of channels) {
		for (let i = 0; i < ch.length; i++) {
			const x = ch[i];
			const a = x < 0 ? -x : x;
			if (a > peak) peak = a;
			sum += x * x;
		}
		count += ch.length;
	}
	return { peak, rms: count ? Math.sqrt(sum / count) : 0 };
}

/** Samples looked at: 85 ms, so that a page that draws ten times a second still misses nothing. */
const WINDOW = 4096;

/** Listens to a node, both sides, without changing what it plays. */
export class MeterTap {
	private readonly splitter: ChannelSplitterNode;
	private readonly sides: AnalyserNode[];
	private readonly data = [new Float32Array(WINDOW), new Float32Array(WINDOW)];
	private read = 0;

	constructor(
		private readonly ctx: BaseAudioContext,
		private readonly node: AudioNode
	) {
		this.splitter = ctx.createChannelSplitter(2);
		// a mono sound is on both sides
		this.splitter.channelCount = 2;
		this.splitter.channelCountMode = 'explicit';
		node.connect(this.splitter);
		this.sides = [0, 1].map((c) => {
			const a = ctx.createAnalyser();
			a.fftSize = WINDOW;
			this.splitter.connect(a, c);
			return a;
		});
	}

	/** Of what has played since the last call (or of the last 85 ms, if that is longer ago). */
	level(): Level {
		const now = this.ctx.currentTime;
		const passed = Math.ceil((now - this.read) * this.ctx.sampleRate);
		if (passed <= 0) return NO_LEVEL;
		this.read = now;
		const n = Math.max(128, Math.min(WINDOW, passed));
		return levelOf(
			this.sides.map((a, c) => {
				a.getFloatTimeDomainData(this.data[c]);
				return this.data[c].subarray(WINDOW - n);
			})
		);
	}

	close() {
		this.node.disconnect(this.splitter);
		this.splitter.disconnect();
	}
}

/**
 * How a meter moves: up at once, down at a steady pace, with the highest peak held for a while and
 * overs kept until they are cleared.
 */
export class MeterFall {
	peak = 0;
	rms = 0;
	/** The highest peak of the last while. */
	hold = 0;
	/** The highest peak since `clear`. */
	max = 0;
	private heldAt = -Infinity;
	private at: number | null = null;

	constructor(
		private readonly dbPerSecond = 24,
		private readonly holdSeconds = 1.5
	) {}

	/** `now` in seconds, of any clock that only goes forward. */
	update(level: Level, now: number): this {
		const fall = 10 ** ((-this.dbPerSecond * (this.at === null ? 0 : now - this.at)) / 20);
		this.at = now;
		this.peak = Math.max(level.peak, this.peak * fall);
		this.rms = Math.max(level.rms, this.rms * fall);
		if (level.peak >= this.hold) {
			this.hold = level.peak;
			this.heldAt = now;
		} else if (now - this.heldAt > this.holdSeconds)
			this.hold = Math.max(this.peak, this.hold * fall);
		this.max = Math.max(this.max, level.peak);
		return this;
	}

	clear() {
		this.max = 0;
	}
}

/** Where a level is on a meter that shows `floor` dB to `top` dB, 0..1. */
export function meterPosition(gain: number, floor = -60, top = 0): number {
	return Math.max(0, Math.min(1, (gainToDb(gain) - floor) / (top - floor)));
}
