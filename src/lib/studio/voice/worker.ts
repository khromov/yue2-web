/// <reference lib="webworker" />
// The voices at work: one line at a time, as the page asks for the next when it has the last. How
// each line was spoken is kept, so that one whose notes, chords or tempo changed is only laid anew.

import type { VoiceId } from './catalog';
import { Reader } from './reader';
import type { LineSound, VoiceLine } from './types';

export interface VoiceRequest {
	/** null: the stand-in of ?mock. */
	voice: VoiceId | null;
	line: VoiceLine;
	/** Where the pitch finder's network is, for a voice that needs it. */
	finder: string;
}

export type VoiceResponse =
	/** null: there is nothing in the line to say. */
	| { type: 'made'; sound: LineSound | null }
	/** `lost`: the voice itself can't be had, and no other line can be either. */
	| { type: 'error'; message: string; lost: boolean };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: VoiceResponse, transfer: Transferable[] = []) =>
	scope.postMessage(msg, transfer);

let finderAt = '';
const reader = new Reader(async (voice) =>
	voice === null
		? (await import('./stand-in')).standIn
		: (await import('./speakers')).loadSpeaker(voice, finderAt)
);

scope.onmessage = async ({ data: { voice, line, finder } }: MessageEvent<VoiceRequest>) => {
	finderAt = finder;
	try {
		await reader.load(voice);
	} catch (e) {
		return fail(e, true);
	}
	try {
		const sound = await reader.make(voice, line);
		post({ type: 'made', sound }, sound ? [sound.audio.buffer] : []);
	} catch (e) {
		fail(e, false);
	}
};

function fail(e: unknown, lost: boolean) {
	console.error(e);
	post({ type: 'error', message: (e instanceof Error && e.message) || String(e), lost });
}
