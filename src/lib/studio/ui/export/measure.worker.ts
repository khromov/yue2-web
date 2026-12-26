/// <reference lib="webworker" />
// Measures one sound (measure.ts): it is sent the channels, and answers once.

import { measureSound, type MeasureReply } from './measure';

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = ({ data }: MessageEvent<Float32Array[]>) => {
	let reply: MeasureReply;
	try {
		reply = { facts: measureSound(data) };
	} catch (e) {
		reply = { error: e instanceof Error ? e.message : String(e) };
	}
	scope.postMessage(reply);
};
