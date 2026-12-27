// The studio's one audio context, made when sound is first asked for and put to sleep when nothing
// has needed it for a while: a running one keeps the sound hardware and the tab awake.

import limiterUrl from './limiter.worklet.ts?worker&url';
import { LOOK_AHEAD } from './limiter';
import { RATE } from './sound';

const SLEEP_MS = 20_000;

/** Where sound goes out through the limiter; without one, straight out. */
export interface Output {
	input: AudioNode;
	/** Frames later than it went in. */
	delay: number;
	/** Told how far the limiter turned down, linear, while it is at work, and 1 when it stops. */
	onGain: ((lowest: number) => void) | null;
	close(): void;
}

export class AudioHost {
	private ctx: AudioContext | null = null;
	private worklets: Promise<boolean> | null = null;
	private users = 0;
	private sleep: ReturnType<typeof setTimeout> | undefined;
	/** On its way to sleep: until this is over the context still says that it runs. */
	private dozing: Promise<void> | null = null;

	/**
	 * The context, running. The first call must come from a click or a key press, or the browser
	 * keeps it silent: then this rejects.
	 */
	async open(): Promise<AudioContext> {
		if (typeof AudioContext === 'undefined') throw new Error('This browser has no Web Audio.');
		// balanced: a recording's delay is measured anyway, and dropouts are worse than 20 ms
		this.ctx ??= new AudioContext({ sampleRate: RATE, latencyHint: 'balanced' });
		const ctx = this.ctx;
		if (this.dozing || ctx.state !== 'running') {
			const wake = async () => {
				await this.dozing;
				if (ctx.state !== 'running') await ctx.resume();
			};
			let timer: ReturnType<typeof setTimeout> | undefined;
			await Promise.race([
				wake(),
				// not allowed yet: resume() stays pending in some browsers
				new Promise((_, no) => {
					timer = setTimeout(() => no(new Error('The browser did not let the sound start.')), 4000);
				})
			]).finally(() => clearTimeout(timer));
		}
		return ctx;
	}

	/** Keeps the context awake until the returned function is called. */
	use(): () => void {
		this.users++;
		clearTimeout(this.sleep);
		let done = false;
		return () => {
			if (done) return;
			done = true;
			if (--this.users > 0) return;
			this.sleep = setTimeout(() => {
				if (this.users || this.ctx?.state !== 'running') return;
				const over = () => void (this.dozing = null);
				this.dozing = this.ctx.suspend().then(over, over);
			}, SLEEP_MS);
		};
	}

	/** A way out with the limiter in it. Only a page without a secure origin has no worklets. */
	async output(ctx: AudioContext, to: AudioNode = ctx.destination): Promise<Output> {
		this.worklets ??= (async () => {
			try {
				await ctx.audioWorklet.addModule(limiterUrl);
				return true;
			} catch {
				return false;
			}
		})();
		const has = await this.worklets;
		if (!has) {
			const input = ctx.createGain();
			input.connect(to);
			return { input, delay: 0, onGain: null, close: () => input.disconnect() };
		}
		const node = new AudioWorkletNode(ctx, 'studio-limiter', {
			numberOfInputs: 1,
			numberOfOutputs: 1,
			outputChannelCount: [2],
			channelCount: 2,
			channelCountMode: 'explicit'
		});
		node.connect(to);
		const out: Output = {
			input: node,
			delay: LOOK_AHEAD,
			onGain: null,
			close: () => {
				node.disconnect();
				node.port.onmessage = null;
				node.port.postMessage(null); // or the audio thread runs it as long as the page is open
			}
		};
		node.port.onmessage = (e: MessageEvent<number>) => out.onGain?.(e.data);
		return out;
	}
}

/** The page's. */
export const audioHost = new AudioHost();

/** Seconds from a frame being computed to its being heard, as far as the browser says. */
export function outputLatency(ctx: AudioContext): number {
	// Firefox reports no baseLatency, old Safari no outputLatency
	return (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
}
