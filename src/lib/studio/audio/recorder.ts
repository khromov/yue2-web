// Recording a voice or an instrument to the song. Nothing here touches the microphone before
// `open`: that is the call that makes the browser ask for it.

import { CancelledError } from '../../yue2/cancelled';
import type { CaptureOrder } from './capture.worklet';
import captureUrl from './capture.worklet.ts?worker&url';
import type { Player } from './player';
import { audioHost, type AudioHost } from './context';
import { MeterTap, NO_LEVEL, type Level } from './meters';
import { PeakBuilder, type Peaks } from './peaks';
import {
	assemble,
	findTests,
	roundsOf,
	TEST_COUNT,
	TEST_GAP,
	testSound,
	trueChannels,
	type Calibration,
	type Packet,
	type Recording
} from './recording';
import { RATE, startTime } from './sound';

/**
 * denied: by the person or the system; missing: no input, or not the one asked for; busy: another
 * program has it; unsupported: this browser or an insecure page can't.
 */
export type RecorderProblem = 'denied' | 'missing' | 'busy' | 'unsupported' | 'failed';

export class RecorderError extends Error {
	constructor(
		readonly problem: RecorderProblem,
		message: string
	) {
		super(message);
	}
}

export interface InputInfo {
	deviceId: string;
	/** The device's own name; '' where the browser keeps it to itself. */
	label: string;
}

export interface RecordOptions {
	/** Quarter notes: where the take shall start. In a loop, the loop's start. */
	from: number;
	/** Where it shall end; absent: where it is stopped. The song plays on until `stop`. */
	to?: number;
	/** Quarter notes heard before `from`, to come in from. */
	preRoll?: number;
	/** Bars clicked before anything plays. */
	countIn?: number;
}

export interface RecorderOptions {
	host?: AudioHost;
	/** The input went away: unplugged, or taken back by the browser. */
	onLost?(): void;
}

interface Input {
	ctx: AudioContext;
	stream: MediaStream;
	source: MediaStreamAudioSourceNode;
	capture: AudioWorkletNode;
	sink: GainNode;
	monitor: GainNode;
	meter: MeterTap;
	settings: MediaTrackSettings;
	info: InputInfo;
	/** Lets the context sleep again. */
	release(): void;
}

/** An input's own delay when the browser doesn't tell, seconds. */
const USUAL_INPUT = 0.012;

/** Audio inputs there are. Names only once the microphone has been allowed. */
export async function audioInputs(): Promise<InputInfo[]> {
	const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
	return devices
		.filter((d) => d.kind === 'audioinput')
		.map(({ deviceId, label }) => ({ deviceId, label }));
}

export class Recorder {
	/** What a calibration found, seconds; null: go by what the browser says. */
	measured: number | null = null;
	private readonly host: AudioHost;
	private input: Input | null = null;
	/** Counts `open` and `close`: an input asked for before the last of them isn't wanted now. */
	private asked = 0;
	private packets: Packet[] | null = null;
	private outline = new PeakBuilder();
	private punch: { from: number; to: number | null } | null = null;
	private monitoring = false;
	private flushed: (() => void) | null = null;
	private stopping: Promise<Recording | null> | null = null;

	constructor(
		private readonly player: Player,
		private readonly options: RecorderOptions = {}
	) {
		this.host = options.host ?? audioHost;
	}

	get state(): 'closed' | 'armed' | 'recording' {
		return !this.input ? 'closed' : this.punch ? 'recording' : 'armed';
	}

	/** The input in use. */
	get device(): InputInfo | null {
		return this.input?.info ?? null;
	}

	/**
	 * Asks for the microphone and listens: the level moves, nothing is kept yet. Rejects with a
	 * CancelledError when it was closed, or opened again, before the browser had an answer.
	 */
	async open(deviceId?: string): Promise<InputInfo> {
		this.close();
		if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia)
			throw new RecorderError('unsupported', 'This page cannot use a microphone.');
		const { asked } = this;
		const check = () => {
			if (asked !== this.asked) throw new CancelledError();
		};
		// the question may stand there for longer than the context stays awake by itself
		const release = this.host.use();
		let stream: MediaStream | null = null;
		try {
			const ctx = await this.player.open();
			check();
			stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					// as it is: these are made for calls, and turn music into something else
					echoCancellation: false,
					noiseSuppression: false,
					autoGainControl: false,
					channelCount: { ideal: 2 },
					...(deviceId ? { deviceId: { exact: deviceId } } : {})
				}
			});
			check();
			await ctx.audioWorklet.addModule(captureUrl);
			check();
			this.input = this.connect(ctx, stream, deviceId ?? '', release);
			return this.input.info;
		} catch (e) {
			// nobody would turn this microphone off again
			for (const t of stream?.getTracks() ?? []) t.stop();
			release();
			throw e instanceof CancelledError ? e : asProblem(e);
		}
	}

	private connect(
		ctx: AudioContext,
		stream: MediaStream,
		deviceId: string,
		release: () => void
	): Input {
		// Firefox before 148 refuses a device of another rate here
		const source = ctx.createMediaStreamSource(stream);
		const capture = new AudioWorkletNode(ctx, 'studio-capture', {
			numberOfInputs: 1,
			numberOfOutputs: 1,
			channelCountMode: 'max'
		});
		capture.port.onmessage = (e: MessageEvent<Packet | null>) => this.receive(e.data);
		// a node that leads nowhere may not be run
		const sink = ctx.createGain();
		sink.gain.value = 0;
		source.connect(capture).connect(sink).connect(ctx.destination);
		const monitor = ctx.createGain();
		monitor.gain.value = this.monitoring ? 1 : 0;
		source.connect(monitor).connect(ctx.destination);
		const track = stream.getAudioTracks()[0];
		const settings = track.getSettings();
		track.addEventListener('ended', () => {
			if (this.input?.stream === stream) this.options.onLost?.();
		});
		const info = { deviceId: settings.deviceId ?? deviceId, label: track.label };
		const meter = new MeterTap(ctx, source);
		return { ctx, stream, source, capture, sink, monitor, meter, settings, info, release };
	}

	/** Lets the microphone go. What is being recorded is dropped: `stop` first to keep it. */
	close() {
		this.asked++;
		const i = this.input;
		this.input = null;
		this.punch = null;
		this.packets = null;
		this.stopping = null;
		if (!i) return;
		i.capture.port.onmessage = null;
		i.capture.port.postMessage(null satisfies CaptureOrder);
		i.meter.close();
		for (const node of [i.source, i.capture, i.sink, i.monitor]) node.disconnect();
		for (const t of i.stream.getTracks()) t.stop();
		i.release();
	}

	/** What comes in, since the last call. */
	level(): Level {
		return this.input?.meter.level() ?? NO_LEVEL;
	}

	/** Hear the input through the app: late by 20 ms and more, so off unless asked for. */
	setMonitor(on: boolean) {
		this.monitoring = on;
		if (this.input) this.input.monitor.gain.value = on ? 1 : 0;
	}

	/** The delay as the browser tells it, seconds: rough, 10 to 30 ms off on some machines. */
	get estimate(): number {
		const own = this.input?.settings as { latency?: number } | undefined;
		return this.player.delay + (own?.latency || USUAL_INPUT);
	}

	/** The delay that is taken out of the next take. */
	get latency(): number {
		return this.measured ?? this.estimate;
	}

	/** Starts the song and keeps what comes in from the first click on. */
	async record(o: RecordOptions): Promise<void> {
		if (!this.input) throw new Error('No input is open.');
		if (this.packets) throw new Error('It is recording already.');
		this.player.stop();
		this.punch = { from: o.from, to: o.to ?? null };
		this.capture(true);
		try {
			await this.player.play({
				from: Math.max(0, o.from - (o.preRoll ?? 0)),
				countIn: o.countIn,
				endless: true
			});
		} catch (e) {
			this.capture(false);
			this.punch = null;
			this.packets = null;
			throw e;
		}
	}

	/** Seconds that have come in, and their outline for drawing while it runs. */
	progress(): { seconds: number; peaks: Peaks } {
		const peaks = this.outline.peaks();
		return { seconds: peaks.frames / RATE, peaks };
	}

	/**
	 * Stops the song and gives what was recorded; null when nothing came in. Asked for twice, it is
	 * the same recording both times.
	 */
	stop(): Promise<Recording | null> {
		if (!this.punch) return Promise.resolve(null);
		if (!this.stopping) {
			const stopping: Promise<Recording | null> = this.finish(this.punch).finally(() => {
				if (this.stopping === stopping) this.stopping = null;
			});
			this.stopping = stopping;
		}
		return this.stopping;
	}

	private async finish(punch: { from: number; to: number | null }): Promise<Recording | null> {
		const { latency } = this;
		// what was sung to the last moment is still on its way
		await wait(1000 * Math.min(0.5, latency) + 20);
		if (this.punch !== punch) return null; // closed meanwhile
		const { history } = this.player;
		this.player.stop();
		const packets = await this.collect();
		if (this.punch === punch) this.punch = null;
		if (!packets.length) return null;
		const { channels, first, gaps } = assemble(packets);
		const frames = channels[0].length;
		return {
			channels: trueChannels(channels),
			frames,
			rounds: roundsOf(history, { first, frames }, Math.round(latency * RATE), punch),
			latency,
			gaps,
			peak: channels.reduce((m, ch) => ch.reduce((p, x) => Math.max(p, Math.abs(x)), m), 0)
		};
	}

	/**
	 * Measures the delay: plays six short sounds and listens for them. The speakers must be on, or a
	 * headphone held to the microphone. null: not heard; `measured` stays as it was then.
	 */
	async calibrate(): Promise<Calibration | null> {
		const { input } = this;
		const out = this.player.testInput;
		if (!input || !out) throw new Error('No input is open.');
		if (this.packets) throw new Error('It is recording.');
		const { ctx } = input;
		this.player.stop();
		this.capture(true);
		const buffer = ctx.createBuffer(1, testSound().length, RATE);
		buffer.copyToChannel(testSound(), 0);
		const begin = Math.ceil((ctx.currentTime + 0.3) * RATE);
		const starts = Array.from({ length: TEST_COUNT }, (_, i) => begin + i * TEST_GAP * RATE);
		for (const at of starts) {
			const s = ctx.createBufferSource();
			s.buffer = buffer;
			s.connect(out);
			s.start(startTime(at));
		}
		await wait(1000 * (0.3 + TEST_COUNT * TEST_GAP + 0.2));
		const packets = await this.collect();
		if (!packets.length) return null;
		const { channels, first } = assemble(packets);
		const found = findTests(
			trueChannels(channels)[0],
			starts.map((s) => s - first)
		);
		if (found) this.measured = found.latency;
		return found;
	}

	private capture(on: boolean) {
		if (on) {
			this.packets = [];
			this.outline = new PeakBuilder();
		}
		this.input?.capture.port.postMessage(on satisfies CaptureOrder);
	}

	/** Ends the capture and waits for its last packet. Nothing when it was closed meanwhile. */
	private async collect(): Promise<Packet[]> {
		const { packets } = this;
		const last = new Promise<void>((done) => (this.flushed = done));
		this.capture(false);
		await Promise.race([last, wait(1000)]);
		if (!packets || this.packets !== packets) return [];
		this.packets = null;
		return packets;
	}

	private receive(p: Packet | null) {
		if (!p) this.flushed?.();
		else if (this.packets) {
			this.packets.push(p);
			this.outline.add(p.channels);
		}
	}
}

function wait(ms: number): Promise<void> {
	return new Promise((done) => setTimeout(done, ms));
}

function asProblem(e: unknown): RecorderError {
	const name = e instanceof Error || e instanceof DOMException ? e.name : '';
	const text = e instanceof Error ? e.message : String(e);
	if (name === 'NotAllowedError' || name === 'SecurityError')
		return new RecorderError('denied', text);
	if (name === 'NotFoundError' || name === 'OverconstrainedError')
		return new RecorderError('missing', text);
	if (name === 'NotReadableError' || name === 'AbortError') return new RecorderError('busy', text);
	if (name === 'NotSupportedError') return new RecorderError('unsupported', text);
	return new RecorderError('failed', text);
}
