/// <reference lib="webworker" />
// The worker of the listening tools. One job at a time: client.ts sends the next when the last has
// answered, and ends the worker to stop one.

import { runJob, transfers, type AnalysisJob, type AnalysisResults } from './jobs';

export interface AnalysisRequest {
	job: AnalysisJob;
	/** Where the pitch network is; null: the stand-in of ?mock. */
	model: string | null;
}

export type AnalysisResponse =
	| { type: 'progress'; fraction: number }
	| { type: 'result'; result: AnalysisResults[AnalysisJob['type']] }
	| { type: 'error'; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

function post(msg: AnalysisResponse, transfer: Transferable[] = []) {
	scope.postMessage(msg, transfer);
}

scope.onmessage = async ({ data: { job, model } }: MessageEvent<AnalysisRequest>) => {
	const finder = async () =>
		model === null
			? (await import('./stand-in')).plainFinder
			: (await import('./swift-f0')).loadSwiftF0(model);
	try {
		const result = await runJob(job, finder, (fraction) => post({ type: 'progress', fraction }));
		post({ type: 'result', result }, transfers(result));
	} catch (err) {
		console.error(err);
		post({ type: 'error', message: (err instanceof Error && err.message) || String(err) });
	}
};
