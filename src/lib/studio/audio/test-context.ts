// For the specs: as much of an AudioContext as the player uses, in plain code, so that what it
// schedules can be listened to in Node. Time passes only when `run` is called. Real engines are
// tried by hand; this keeps the logic from breaking.

import { vi } from 'vitest';
import { RATE } from './sound';

type Samples = [Float32Array, Float32Array];
const BLOCK = 480;

class Param {
	private events: { at: number; to: number; type: 'set' | 'ramp' | 'target'; tau: number }[] = [];
	constructor(private base: number) {}
	get value() {
		return this.base;
	}
	set value(v: number) {
		this.base = v;
	}
	cancelScheduledValues(at: number) {
		this.events = this.events.filter((e) => e.at < at);
	}
	setValueAtTime(to: number, at: number) {
		this.events.push({ at, to, type: 'set', tau: 0 });
	}
	linearRampToValueAtTime(to: number, at: number) {
		this.events.push({ at, to, type: 'ramp', tau: 0 });
	}
	setTargetAtTime(to: number, at: number, tau: number) {
		this.events.push({ at, to, type: 'target', tau });
	}
	/** The value at a time, from the events before it and the ramp it is in. */
	at(t: number): number {
		const events = this.events.sort((a, b) => a.at - b.at);
		let v = this.base;
		let since = 0;
		for (const [i, e] of events.entries()) {
			if (e.type === 'ramp') {
				if (t < e.at) return t <= since ? v : v + ((e.to - v) * (t - since)) / (e.at - since);
				v = e.to;
			} else if (t < e.at) return v;
			else if (e.type === 'set') v = e.to;
			else {
				const next = events[i + 1];
				const until = Math.min(t, next?.at ?? Infinity);
				v = e.to + (v - e.to) * Math.exp(-(until - e.at) / e.tau);
				since = until;
				continue;
			}
			since = e.at;
		}
		return v;
	}
}

class Node {
	channelCount = 2;
	channelCountMode = 'max';
	private inputs = new Set<Node>();
	private made: { from: number; out: Samples } | null = null;
	constructor(readonly ctx: TestContext) {}
	connect<T extends Node>(to: T): T {
		to.inputs.add(this);
		return to;
	}
	disconnect(to?: Node) {
		if (to) to.inputs.delete(this);
		else for (const n of this.ctx.nodes) n.inputs.delete(this);
	}
	protected sum(from: number): Samples {
		const out: Samples = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
		for (const n of this.inputs) {
			const x = n.block(from);
			for (let c = 0; c < 2; c++) for (let i = 0; i < BLOCK; i++) out[c][i] += x[c][i];
		}
		return out;
	}
	block(from: number): Samples {
		if (this.made?.from !== from) this.made = { from, out: this.make(from) };
		return this.made.out;
	}
	protected make(from: number): Samples {
		return this.sum(from);
	}
}

class Gain extends Node {
	gain = new Param(1);
	protected override make(from: number) {
		const out = this.sum(from);
		for (let i = 0; i < BLOCK; i++) {
			const g = this.gain.at((from + i) / RATE);
			out[0][i] *= g;
			out[1][i] *= g;
		}
		return out;
	}
}

/** The panner of the specification, for as many channels as it was told to have. */
class Panner extends Node {
	pan = new Param(0);
	protected override make(from: number) {
		const [l, r] = this.sum(from);
		for (let i = 0; i < BLOCK; i++) {
			const pan = this.pan.at((from + i) / RATE);
			const [a, b] = [l[i], r[i]];
			if (this.channelCount === 1) {
				const x = ((pan + 1) * Math.PI) / 4;
				[l[i], r[i]] = [a * Math.cos(x), a * Math.sin(x)];
			} else {
				const x = ((pan <= 0 ? pan + 1 : pan) * Math.PI) / 2;
				if (pan <= 0) [l[i], r[i]] = [a + b * Math.cos(x), b * Math.sin(x)];
				else [l[i], r[i]] = [a * Math.cos(x), b + a * Math.sin(x)];
			}
		}
		return [l, r] as Samples;
	}
}

class Source extends Node {
	buffer: { data: Float32Array[]; length: number } | null = null;
	onended: (() => void) | null = null;
	private from = Infinity;
	private until = Infinity;
	start(at: number) {
		// a start between two samples would interpolate: only whole ones are played here
		if (Math.abs(at * RATE - Math.round(at * RATE)) > 0.001) throw new Error('Between samples');
		this.from = Math.round(at * RATE);
		if (this.from < this.ctx.frame) throw new Error('Started in the past');
		this.ctx.started.push({ at: this.from, frames: this.buffer!.length });
	}
	stop(at = 0) {
		this.until = Math.round(at * RATE);
	}
	protected override make(from: number) {
		const out: Samples = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
		const { data, length } = this.buffer!;
		for (let i = 0; i < BLOCK; i++) {
			const at = from + i - this.from;
			if (at < 0 || at >= length || from + i >= this.until) continue;
			out[0][i] = data[0][at];
			out[1][i] = data[data.length - 1][at];
		}
		return out;
	}
}

/** Hears the left side only: enough to tell whether a meter hangs on what plays. */
class Analyser extends Node {
	fftSize = 2048;
	private last = new Float32Array(8192);
	/** It leads nowhere, and is run all the same. */
	listen(from: number) {
		this.last.copyWithin(0, BLOCK);
		this.last.set(this.block(from)[0], this.last.length - BLOCK);
	}
	getFloatTimeDomainData(out: Float32Array) {
		out.set(this.last.subarray(this.last.length - out.length));
	}
}

/** What the scripts of the audio thread are written against. */
interface Processor {
	port: Port;
	process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}
interface Port {
	onmessage: ((e: { data: unknown }) => void) | null;
	postMessage(data: unknown): void;
}
const processors = new Map<string, new () => Processor>();

/** Runs the real processors, as an AudioWorkletNode does; for vi.stubGlobal. */
class Worklet extends Node {
	readonly port: Port;
	/** It said that it is through. */
	ended = false;
	private readonly processor: Processor;
	constructor(ctx: TestContext, name: string) {
		super(ctx);
		ctx.nodes.push(this);
		this.processor = new (processors.get(name)!)();
		const inner = this.processor.port;
		const port: Port = {
			onmessage: null,
			postMessage: (data) => queueMicrotask(() => inner.onmessage?.({ data }))
		};
		inner.postMessage = (data) => queueMicrotask(() => port.onmessage?.({ data }));
		this.port = port;
	}
	protected override make(from: number) {
		frameNow = from;
		const out: Samples = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
		if (!this.ended) this.ended = !this.processor.process([this.sum(from)], [out]);
		return out;
	}
}
let frameNow = 0;

/** The globals of the page and the audio thread that worklets need, and the scripts themselves. */
export async function stubWorklets() {
	vi.stubGlobal('AudioWorkletNode', Worklet);
	vi.stubGlobal(
		'AudioWorkletProcessor',
		class {
			port: Port = { onmessage: null, postMessage: () => {} };
		}
	);
	vi.stubGlobal('registerProcessor', (name: string, p: new () => Processor) =>
		processors.set(name, p)
	);
	vi.stubGlobal('sampleRate', RATE);
	Object.defineProperty(globalThis, 'currentFrame', { configurable: true, get: () => frameNow });
	await Promise.all([import('./capture.worklet'), import('./limiter.worklet')]);
}

export class TestContext {
	readonly sampleRate = RATE;
	readonly baseLatency = 0.01;
	readonly outputLatency = 0;
	readonly state = 'running';
	frame = 0;
	readonly nodes: Node[] = [];
	readonly destination = this.add(new Node(this));
	/** Every buffer that was started. */
	readonly started: { at: number; frames: number }[] = [];
	private readonly heard: Samples[] = [];
	/** The frame the page has been told of. */
	private told = 0;

	get currentTime() {
		return this.told / RATE;
	}
	private add<T extends Node>(n: T): T {
		this.nodes.push(n);
		return n;
	}
	createGain = () => this.add(new Gain(this));
	createStereoPanner = () => this.add(new Panner(this));
	createBufferSource = () => this.add(new Source(this));
	createChannelSplitter = () => this.add(new Node(this));
	createAnalyser = () => this.add(new Analyser(this));
	/** A microphone that hears nothing but a steady 0.25. */
	createMediaStreamSource = () => {
		const input = this.createBufferSource();
		const buffer = this.createBuffer(1, 60 * RATE);
		buffer.data[0].fill(0.25);
		input.buffer = buffer;
		input.start(this.currentTime);
		return input;
	};
	readonly audioWorklet = { addModule: () => Promise.resolve() };
	createDelay = () => Object.assign(this.add(new Node(this)), { delayTime: new Param(0) });
	createBuffer(channels: number, length: number) {
		const data = Array.from({ length: channels }, () => new Float32Array(length));
		return {
			data,
			length,
			numberOfChannels: channels,
			getChannelData: (c: number) => data[c],
			copyToChannel: (from: Float32Array, c: number) => data[c].set(from)
		};
	}

	/** Lets time pass, with the page's timers and promises. Needs vi.useFakeTimers(). */
	async run(seconds: number) {
		for (const end = this.frame + Math.round(seconds * RATE); this.frame < end;) {
			this.play();
			this.told = this.frame;
			await vi.advanceTimersByTimeAsync((BLOCK / RATE) * 1000);
		}
	}

	private play() {
		this.heard.push(this.destination.block(this.frame));
		for (const n of this.nodes) if (n instanceof Analyser) n.listen(this.frame);
		this.frame += BLOCK;
	}

	/**
	 * The page computes for so long in one task. As in Firefox the clock it sees stands still for that
	 * time, until a message opens a new task.
	 */
	compute(seconds: number) {
		for (const end = this.frame + Math.round(seconds * RATE); this.frame < end;) this.play();
	}

	stubMessages() {
		const right = () => (this.told = this.frame);
		vi.stubGlobal(
			'MessageChannel',
			class {
				port1 = { onmessage: null as (() => void) | null, close: () => {} };
				port2 = {
					postMessage: () =>
						queueMicrotask(() => {
							right();
							this.port1.onmessage?.();
						})
				};
			}
		);
	}

	/** What came out so far: sample n is context frame n. */
	get output(): Samples {
		return [0, 1].map((c) => {
			const out = new Float32Array(this.heard.length * BLOCK);
			this.heard.forEach((b, i) => out.set(b[c], i * BLOCK));
			return out;
		}) as Samples;
	}

	get asContext(): AudioContext {
		return this as unknown as AudioContext;
	}
}
