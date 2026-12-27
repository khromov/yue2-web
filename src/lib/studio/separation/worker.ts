/// <reference lib="webworker" />
// The splitter's worker: owns the network on the GPU and does the arithmetic around it. One job
// at a time: splitter.ts sends the next when the last has answered, and ends the worker to stop one.

import { setModelBaseOverride } from '../../yue2/models';
import { SPLITTERS, type SplitterId } from './catalog';
import { openNet, type OpenNet, type SplitProgress } from './net';
import { separate, type Stem } from './separate';

export type SplitterRequest =
	| { type: 'split'; model: SplitterId; audio: Float32Array; modelBase: string | null }
	| { type: 'release' };

export type SplitterResponse =
	| { type: 'progress'; progress: SplitProgress }
	| { type: 'stems'; stems: Stem[] }
	| { type: 'released' }
	/** The GPU went away since the last split. Nothing was done: a new worker can. */
	| { type: 'lost' }
	| { type: 'error'; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;
let loaded: { id: SplitterId; net: OpenNet } | null = null;

function post(msg: SplitterResponse, transfer: Transferable[] = []) {
	scope.postMessage(msg, transfer);
}

async function release() {
	const was = loaded;
	loaded = null;
	await was?.net.release();
}

async function split(msg: SplitterRequest & { type: 'split' }) {
	const onProgress = (progress: SplitProgress) => post({ type: 'progress', progress });
	setModelBaseOverride(msg.modelBase);
	const model = SPLITTERS[msg.model];
	// onnxruntime never recovers from it, with whichever model
	if (loaded && !(await loaded.net.alive())) return post({ type: 'lost' });
	if (loaded?.id !== msg.model) {
		await release(); // never two of them on the GPU
		loaded = { id: msg.model, net: await openNet(model, onProgress) };
	}
	const { stems } = await separate(loaded.net, model.net, msg.audio, {
		onWindow: (done, total) => onProgress({ stage: 'split', done, total })
	});
	stems.sort((a, b) => model.stems.indexOf(a.kind) - model.stems.indexOf(b.kind));
	post(
		{ type: 'stems', stems },
		stems.map((s) => s.audio.buffer)
	);
}

scope.onmessage = async (e: MessageEvent<SplitterRequest>) => {
	try {
		if (e.data.type === 'split') await split(e.data);
		else {
			await release();
			post({ type: 'released' });
		}
	} catch (err) {
		console.error(err);
		let message = (err instanceof Error && err.message) || String(err);
		// onnxruntime itself says no more than "unreachable" then
		if (loaded && !(await loaded.net.alive())) message = 'The GPU stopped working. Try again.';
		post({ type: 'error', message });
	}
};
