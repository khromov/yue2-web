// Takes what comes in on the audio thread and hands it on in packets that say which frame of the
// context they begin at: so a take can be put in its place, and a block the browser lost is seen.
// Loaded with `?worker&url`.

import type { Packet } from './recording';

declare class AudioWorkletProcessor {
	readonly port: MessagePort;
}
declare function registerProcessor(name: string, p: new () => AudioWorkletProcessor): void;
declare const currentFrame: number;

/** Frames a packet holds: 43 ms. */
const SIZE = 2048;

/** true: keep what comes in; false: that was all, send the rest; null: not needed any more. */
export type CaptureOrder = boolean | null;

registerProcessor(
	'studio-capture',
	class extends AudioWorkletProcessor {
		private on = false;
		private over = false;
		private packet: Packet | null = null;
		private filled = 0;
		/** The frame the next block should have. */
		private next = 0;

		constructor() {
			super();
			this.port.onmessage = (e: MessageEvent<CaptureOrder>) => {
				this.on = !!e.data;
				this.over = e.data === null;
				if (this.on || this.over) return;
				this.flush();
				this.port.postMessage(null); // that was all
			};
		}

		process(inputs: Float32Array[][]): boolean {
			// or it would be run for as long as the page is open
			if (this.over) return false;
			// as many channels as the input really has; none while it gives nothing
			const input = inputs[0];
			if (!this.on || !input.length) return true;
			const n = input[0].length;
			const p = this.packet;
			// Chromium now and then gives one block the number of the one before it: only a number
			// ahead of our own count means that something was lost
			const frame = Math.max(this.next, currentFrame);
			if (p && (p.channels.length !== input.length || frame !== this.next)) this.flush();
			this.next = frame + n;
			this.packet ??= {
				frame,
				channels: input.map(() => new Float32Array(SIZE))
			};
			for (let c = 0; c < input.length; c++) this.packet.channels[c].set(input[c], this.filled);
			this.filled += n;
			if (this.filled + n > SIZE) this.flush();
			return true;
		}

		private flush() {
			const p = this.packet;
			if (p && this.filled) {
				const channels = p.channels.map((ch) => ch.slice(0, this.filled));
				this.port.postMessage(
					{ frame: p.frame, channels } satisfies Packet,
					channels.map((ch) => ch.buffer)
				);
			}
			this.packet = null;
			this.filled = 0;
		}
	}
);
