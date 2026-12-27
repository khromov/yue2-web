/// <reference lib="webworker" />
// The worker of the listening tools. One job at a time: client.ts sends the next when the last has
// answered, and ends the worker to stop one.

import { runJob, transfers, type AnalysisJob, type AnalysisResults } from './jobs';

/** A server that finds notes, and how long a sound it takes at once. */
export interface FinderServer {
	server: string;
	seconds: number;
}

/** Where the pitch network is: a file, or a server that runs it; null: the stand-in of ?mock. */
export type FinderAt = string | FinderServer | null;

export interface AnalysisRequest {
	job: AnalysisJob;
	model: FinderAt;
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
	const finder = async () => {
		if (model === null) return (await import('./stand-in')).plainFinder;
		if (typeof model === 'string') return (await import('./swift-f0')).loadSwiftF0(model);
		const [{ distantFinder }, { RemoteClient }] = await Promise.all([
			import('./pitch'),
			import('../../remote/client')
		]);
		const server = new RemoteClient(model.server);
		return distantFinder((audio) => server.hear(audio), model.seconds);
	};
	try {
		const result = await runJob(job, finder, (fraction) => post({ type: 'progress', fraction }));
		post({ type: 'result', result }, transfers(result));
	} catch (err) {
		console.error(err);
		post({ type: 'error', message: (err instanceof Error && err.message) || String(err) });
	}
};
