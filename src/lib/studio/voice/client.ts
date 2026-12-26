// The voice for the page: lines made in a worker, one at a time.

import { asset } from '$app/paths';
import { CancelledError } from '../../yue2/cancelled';
import type { VoiceId } from './catalog';
import type { LineSound, VoiceLine } from './types';
import type { VoiceRequest, VoiceResponse } from './worker';

/** The voice itself can't be had: no other line can be made either. */
export class VoiceLostError extends Error {}

export interface VoiceMaker {
	/** null: there is nothing to say in it. Asked for again only once the last has been answered. */
	make(voice: VoiceId | null, line: VoiceLine): Promise<LineSound | null>;
	/** Ends the worker, and with it what it is at: that rejects with CancelledError. */
	close(): void;
}

/** What is used of a Worker. */
export interface VoiceWorker {
	onmessage: ((e: MessageEvent<VoiceResponse>) => void) | null;
	onerror: ((e: ErrorEvent) => void) | null;
	postMessage(msg: VoiceRequest): void;
	terminate(): void;
}

export function createVoiceMaker(
	spawn: () => VoiceWorker = () =>
		new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
	finder = () => new URL(asset('studio/swift-f0/swift-f0-0.3.0.bin'), document.baseURI).href
): VoiceMaker {
	let worker: VoiceWorker | null = null;
	let refuse: (e: Error) => void = () => {};
	const close = () => {
		worker?.terminate();
		worker = null;
		refuse(new CancelledError());
	};
	return {
		close,
		make: (voice, line) =>
			new Promise((resolve, reject) => {
				const now = (worker ??= spawn());
				refuse = reject;
				now.onmessage = ({ data }) => {
					if (data.type === 'made') resolve(data.sound);
					else reject(new (data.lost ? VoiceLostError : Error)(data.message));
				};
				now.onerror = (e) => {
					// it may have run out of memory: the next line gets a new one
					reject(new VoiceLostError(e.message || 'The voice crashed.'));
					close();
				};
				now.postMessage({ voice, line, finder: finder() });
			})
	};
}
