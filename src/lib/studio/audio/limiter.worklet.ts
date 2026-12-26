// The limiter on the audio thread. Loaded with `?worker&url`, which bundles it into one script.

import { Limiter } from './limiter';

declare class AudioWorkletProcessor {
	readonly port: MessagePort;
}
declare function registerProcessor(name: string, p: new () => AudioWorkletProcessor): void;
declare const sampleRate: number;

/** Reports are for a meter: one every 20 ms is plenty. */
const EVERY = 960;

registerProcessor(
	'studio-limiter',
	class extends AudioWorkletProcessor {
		private readonly limiter = new Limiter(2, sampleRate);
		private lowest = 1;
		private since = 0;
		private told = 1;
		private over = false;

		constructor() {
			super();
			// the one message there is: it isn't needed any more
			this.port.onmessage = () => (this.over = true);
		}

		process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
			if (this.over) return false;
			const out = outputs[0];
			const input = inputs[0];
			// nothing connected or playing: silence goes through all the same, for the tail
			for (let c = 0; c < out.length; c++) {
				const from = input[c] ?? input[0];
				if (from) out[c].set(from);
				else out[c].fill(0);
			}
			this.lowest = Math.min(this.lowest, this.limiter.process(out));
			this.since += out[0].length;
			if (this.since >= EVERY) {
				if (this.lowest < 1 || this.told < 1) this.port.postMessage(this.lowest);
				this.told = this.lowest;
				this.lowest = 1;
				this.since = 0;
			}
			return true;
		}
	}
);
