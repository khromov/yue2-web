/// <reference lib="webworker" />
// Encodes one take to MP3 off the main thread. downloads.svelte.ts starts one worker per take
// and ends it when the MP3 (or an error) comes back.

import { wavToMp3, type Mp3Meta } from './encode';

export type Mp3WorkerRequest = Mp3Meta & { wav: Blob };

export type Mp3WorkerResponse =
	| { type: 'progress'; fraction: number }
	| { type: 'done'; mp3: ArrayBuffer }
	| { type: 'error'; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

function post(msg: Mp3WorkerResponse, transfer: Transferable[] = []) {
	scope.postMessage(msg, transfer);
}

async function run({ wav, ...meta }: Mp3WorkerRequest) {
	try {
		const mp3 = await wavToMp3(await wav.arrayBuffer(), meta, (fraction) =>
			post({ type: 'progress', fraction })
		);
		post({ type: 'done', mp3: mp3.buffer }, [mp3.buffer]);
	} catch (e) {
		post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
	}
}

scope.onmessage = (e: MessageEvent<Mp3WorkerRequest>) => void run(e.data);
