// Keeps an audio context fed: says what should sound in the next seconds as a list of pieces, and
// this loads their samples, starts each on its exact frame, and when the list changes swaps only
// what is no longer on it. It knows nothing of songs: the player, the previews and the metronome
// all give it pieces.

import { RATE, soonFrame, startTime } from './sound';

/** How far ahead pieces are started: a page's timers may come only once a second. */
const AHEAD = 3 * RATE;
/** A change waits for what it needs within this stretch, and has more loaded meanwhile. */
const NEAR = RATE / 2;
const SOON = 2 * RATE;
/** A swap in the middle of a sound: 10 ms, linear, so that the same samples stay the same. */
export const SWAP = 480;
const TICK_MS = 100;
/** Instruments compute their notes on this thread: after so many ms the rest waits for a tick. */
const BUDGET_MS = 12;
/** Samples of pieces that aren't wanted now are kept for this many frames, for loops and undo. */
const KEEP = 4 * RATE;

export interface Piece {
	/** What its samples depend on: the same text, the same samples. */
	data: string;
	/** Context frame it starts at. */
	when: number;
	frames: number;
	channels: 1 | 2;
	/** Where it goes; the same text, the same node. */
	out: string;
	render(): Promise<Float32Array<ArrayBuffer>[]> | Float32Array<ArrayBuffer>[];
	output(): AudioNode;
}

interface Playing {
	piece: Piece;
	/** null while its samples are on their way. */
	node: { source: AudioBufferSourceNode; gain: GainNode } | null;
	/** Where the swap that asked for it is: it comes in there, or as soon as it can. */
	from: number;
}

interface Loaded {
	buffer: AudioBuffer | null;
	/** Its samples are there, or won't come. */
	done: boolean;
	ready: Promise<void>;
	used: number;
}

export interface SchedulerOptions {
	/** Every piece that sounds in context frames [from, to), whole, whatever the stretch. */
	wanted(from: number, to: number): Piece[];
	onError?(e: Error): void;
	/** Called as often as pieces are looked at, about ten times a second. */
	onTick?(now: number): void;
}

export class Scheduler {
	private readonly playing = new Map<string, Playing>();
	private readonly loaded = new Map<string, Loaded>();
	private timer: ReturnType<typeof setInterval> | null = null;
	/** Pieces that came too late to be started on time since `start`. */
	late = 0;

	constructor(
		private readonly ctx: AudioContext,
		private readonly options: SchedulerOptions
	) {}

	/** The context frame being computed about now. */
	get now(): number {
		return Math.round(this.ctx.currentTime * RATE);
	}

	/** The first frame that can still be promised. */
	get soon(): number {
		return soonFrame(this.ctx);
	}

	start() {
		this.late = 0;
		this.timer ??= setInterval(() => this.tick(), TICK_MS);
	}

	/**
	 * Loads what `pieces` need soon after `from`. null: what they need at once is there; else a
	 * promise for that. Time goes on meanwhile, so ask again then: it is kept in a task of its own,
	 * where the clock is right.
	 */
	prepare(pieces: Piece[], from: number): Promise<unknown> | null {
		const missing: Promise<void>[] = [];
		for (const p of pieces) {
			if (p.when >= from + SOON || p.when + p.frames <= from) continue;
			const l = this.load(p);
			if (!l.done && p.when < from + NEAR) missing.push(l.ready);
		}
		return missing.length ? Promise.all(missing).then(newTask) : null;
	}

	/** `wanted` has changed: what isn't on it any more ends at frame `at`, and the new comes in. */
	swap(at: number) {
		const now = this.now;
		const wanted = new Map(this.options.wanted(now, now + AHEAD).map((p) => [keyOf(p), p]));
		for (const [key, p] of this.playing) {
			if (wanted.has(key)) continue;
			this.playing.delete(key);
			end(p, at);
		}
		// all is started first, in this task; what else there is to compute waits for a tick
		this.place(wanted, at, 0);
	}

	private tick() {
		const now = this.now;
		for (const [key, p] of this.playing)
			if (p.piece.when + p.piece.frames < now) this.playing.delete(key);
		const wanted = new Map(this.options.wanted(now, now + AHEAD).map((p) => [keyOf(p), p]));
		this.place(wanted, 0, BUDGET_MS);
		const inUse = new Set([...this.playing.values()].map((p) => p.piece.data));
		for (const [data, l] of this.loaded) {
			if (inUse.has(data)) l.used = now;
			else if (now - l.used > KEEP) this.loaded.delete(data);
		}
		this.options.onTick?.(now);
	}

	private place(wanted: Map<string, Piece>, from: number, budget: number) {
		const urgent = this.now + RATE;
		const until = performance.now() + budget;
		// those that can start at once first: loading the others may take until they are due
		const ready = (p: Piece) => (this.loaded.get(p.data)?.buffer ? 0 : 1);
		const missing = [...wanted].filter(([key]) => !this.playing.has(key));
		for (const [key, piece] of missing.sort(([, a], [, b]) => ready(a) - ready(b))) {
			if (piece.when > urgent && !this.loaded.has(piece.data) && performance.now() >= until)
				continue;
			const p: Playing = { piece, node: null, from };
			this.playing.set(key, p);
			const data = this.load(piece);
			if (data.buffer) this.begin(p, data.buffer);
			else
				void data.ready.then(() => {
					if (this.playing.get(key) === p && data.buffer) this.begin(p, data.buffer);
				});
		}
	}

	private load(piece: Piece): Loaded {
		const known = this.loaded.get(piece.data);
		if (known) return known;
		const l: Loaded = { buffer: null, done: false, ready: Promise.resolve(), used: this.now };
		this.loaded.set(piece.data, l);
		const take = (samples: Float32Array<ArrayBuffer>[]) => {
			l.buffer = this.bufferOf(samples);
			l.done = true;
		};
		// a sound that can't be read is silent
		const fail = (e: unknown) => {
			l.done = true;
			this.options.onError?.(e instanceof Error ? e : new Error(String(e)));
		};
		try {
			const samples = piece.render();
			if (samples instanceof Promise) l.ready = samples.then(take).catch(fail);
			else take(samples);
		} catch (e) {
			fail(e);
		}
		return l;
	}

	private bufferOf(samples: Float32Array<ArrayBuffer>[]): AudioBuffer {
		const buffer = this.ctx.createBuffer(samples.length, samples[0].length, RATE);
		samples.forEach((ch, c) => buffer.copyToChannel(ch, c));
		return buffer;
	}

	private begin(p: Playing, buffer: AudioBuffer) {
		const { piece } = p;
		let at = piece.when;
		let whole = buffer;
		const soon = this.soon;
		// `from` was in time when the swap was made; samples that came later begin when they can
		const first = p.from >= soon - SWAP ? p.from : soon;
		if (at < first) {
			if (at < soon && p.from < soon - SWAP) this.late++;
			const skip = first - at;
			const left = buffer.length - skip;
			if (left <= 0) return;
			const rest = Array.from({ length: buffer.numberOfChannels }, (_, c) => {
				const ch = buffer.getChannelData(c).slice(skip);
				for (let i = 0; i < Math.min(SWAP, left); i++) ch[i] *= i / SWAP;
				return ch;
			});
			whole = this.bufferOf(rest);
			at = first;
		}
		const source = this.ctx.createBufferSource();
		const gain = this.ctx.createGain();
		source.buffer = whole;
		source.connect(gain).connect(piece.output());
		source.onended = () => {
			source.disconnect();
			gain.disconnect();
		};
		source.start(startTime(at));
		p.node = { source, gain };
	}

	/** Everything ends, at frame `at` or as soon as it can. */
	stop(at = this.soon) {
		if (this.timer !== null) clearInterval(this.timer);
		this.timer = null;
		for (const p of this.playing.values()) end(p, at);
		this.playing.clear();
		this.loaded.clear();
	}
}

/**
 * Goes on in a new task. Firefox's clock (currentTime) stands still within one, promises included:
 * after computing for 100 ms it is 100 ms slow, and what is started by it comes too late.
 */
function newTask(): Promise<void> {
	return new Promise((done) => {
		const { port1, port2 } = new MessageChannel();
		port1.onmessage = () => {
			port1.close();
			done();
		};
		port2.postMessage(null);
	});
}

function keyOf(p: Piece): string {
	return `${p.when} ${p.out} ${p.data}`;
}

function end({ piece, node }: Playing, at: number) {
	if (!node) return;
	if (piece.when >= at) {
		node.source.onended = null;
		node.source.stop();
		node.source.disconnect();
		node.gain.disconnect();
		return;
	}
	if (piece.when + piece.frames <= at) return;
	node.gain.gain.setValueAtTime(1, startTime(at));
	node.gain.gain.linearRampToValueAtTime(0, startTime(at + SWAP));
	node.source.stop(startTime(at + SWAP));
}
