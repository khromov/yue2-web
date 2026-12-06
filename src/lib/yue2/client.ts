// Main-thread handle on the engine worker.

import type { BackendId } from './backend';
import type { GenerateResult, PipelineEvent, PlanResult, Selection } from './pipeline';
import type { GenerateRequest } from './request';
import type { WorkerRequest, WorkerResponse } from './worker';

type Pending = {
	resolve: (v: unknown) => void;
	reject: (e: Error) => void;
	onEvent?: (e: PipelineEvent) => void;
};

export class CancelledError extends Error {
	constructor() {
		super('Cancelled.');
	}
}

type Request = WorkerRequest extends infer R
	? R extends { id: number }
		? Omit<R, 'id'>
		: never
	: never;

export class EngineClient {
	private worker: Worker;
	private nextId = 1;
	private pending = new Map<number, Pending>();

	constructor() {
		this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
			const msg = e.data;
			const p = this.pending.get(msg.id);
			if (!p) return;
			if (msg.type === 'event') {
				p.onEvent?.(msg.event);
			} else if (msg.type === 'result') {
				this.pending.delete(msg.id);
				p.resolve(msg.result);
			} else {
				this.pending.delete(msg.id);
				p.reject(msg.aborted ? new CancelledError() : new Error(msg.message));
			}
		};
		this.worker.onerror = (e) => {
			const err = new Error(e.message || 'The engine worker crashed.');
			for (const p of this.pending.values()) p.reject(err);
			this.pending.clear();
		};
	}

	private call<T>(req: Request, onEvent?: (e: PipelineEvent) => void): Promise<T> {
		const id = this.nextId++;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onEvent });
			this.worker.postMessage({ ...req, id });
		});
	}

	configure(modelBase: string | null) {
		return this.call<null>({ type: 'configure', modelBase });
	}

	probe(engine: BackendId, onEvent?: (e: PipelineEvent) => void) {
		return this.call<{ engine: BackendId }>({ type: 'probe', engine }, onEvent);
	}

	plan(selection: Selection, request: GenerateRequest, onEvent?: (e: PipelineEvent) => void) {
		return this.call<PlanResult>({ type: 'plan', selection, request }, onEvent);
	}

	generate(
		selection: Selection,
		request: GenerateRequest,
		onEvent?: (e: PipelineEvent) => void,
		abcIds?: number[]
	) {
		return this.call<GenerateResult>({ type: 'generate', selection, request, abcIds }, onEvent);
	}

	release() {
		return this.call<null>({ type: 'release' });
	}

	cancel() {
		this.worker.postMessage({ id: 0, type: 'cancel' } satisfies WorkerRequest);
	}

	terminate() {
		this.worker.terminate();
		for (const p of this.pending.values()) p.reject(new Error('The engine was stopped.'));
		this.pending.clear();
	}
}

/** WebGPU availability, checked on the main thread before starting an engine. */
export async function checkWebGPU(): Promise<{ ok: boolean; reason?: string; adapter?: string }> {
	const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
	if (!gpu) {
		return {
			ok: false,
			reason:
				'This browser has no WebGPU. Use a recent Chrome or Edge, Safari 26+, or Firefox 141+ on Windows.'
		};
	}
	const adapter = await gpu
		.requestAdapter({ powerPreference: 'high-performance' })
		.catch(() => null);
	if (!adapter) return { ok: false, reason: 'WebGPU is present but no GPU adapter is available.' };
	const info = adapter.info;
	return {
		ok: true,
		adapter: [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' · ')
	};
}
