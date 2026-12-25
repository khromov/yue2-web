// Main-thread handle on the engine worker.

import type { BackendId } from './backend';
import { CancelledError } from './cancelled';
import type { MusicJob, MusicResult, RenderJob, RenderResult } from './edit-types';
import type { GenerateResult, PipelineEvent, PlanResult, Selection } from './pipeline';
import type { GenerateRequest } from './request';
import type { WorkerRequest, WorkerResponse } from './worker';

type Pending = {
	resolve: (v: unknown) => void;
	reject: (e: Error) => void;
	onEvent?: (e: PipelineEvent) => void;
	/** It was asked to stop: whatever the worker had sent before it heard, it ends as cancelled. */
	cancelled?: boolean;
};

export { CancelledError };

type Request = WorkerRequest extends infer R
	? R extends { id: number }
		? Omit<R, 'id'>
		: never
	: never;

export class EngineClient {
	private worker: Worker;
	private nextId = 1;
	private pending = new Map<number, Pending>();
	/**
	 * The long-running request (plan, generate, probe) that cancel() targets: the old page's. A
	 * request given a signal of its own is cancelled by that and never by cancel().
	 */
	private active: number | null = null;
	/** The worker crashed or was stopped: make a new client. */
	dead = false;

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
				if (p.cancelled) p.reject(new CancelledError());
				else p.resolve(msg.result);
			} else {
				this.pending.delete(msg.id);
				p.reject(msg.aborted || p.cancelled ? new CancelledError() : new Error(msg.message));
			}
		};
		this.worker.onerror = (e) => {
			e.preventDefault();
			this.fail(new Error(e.message || 'The engine worker crashed.'));
		};
		this.worker.onmessageerror = () =>
			this.fail(new Error('The engine worker sent a broken message.'));
	}

	private fail(err: Error) {
		this.dead = true;
		this.worker.terminate();
		for (const p of this.pending.values()) p.reject(p.cancelled ? new CancelledError() : err);
		this.pending.clear();
	}

	/**
	 * `cancelBy` 'page': a long request that cancel() stops; a signal: that one stops this request
	 * alone, running or still queued. It rejects with CancelledError once the worker has let go of it,
	 * also when its result was already on the way.
	 */
	private call<T>(
		req: Request,
		onEvent?: (e: PipelineEvent) => void,
		cancelBy?: 'page' | AbortSignal,
		transfer: Transferable[] = []
	): Promise<T> {
		if (this.dead) return Promise.reject(new Error('The engine worker has stopped.'));
		const signal = cancelBy instanceof AbortSignal ? cancelBy : undefined;
		if (signal?.aborted) return Promise.reject(new CancelledError());
		const id = this.nextId++;
		if (cancelBy === 'page') this.active = id;
		const cancel = () => this.cancelRequest(id);
		signal?.addEventListener('abort', cancel, { once: true });
		return new Promise<T>((resolve, reject) => {
			// first the message: one that can't be sent (not plain data) must leave nothing pending
			this.worker.postMessage({ ...req, id }, transfer);
			this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onEvent });
		}).finally(() => {
			signal?.removeEventListener('abort', cancel);
			if (this.active === id) this.active = null;
		});
	}

	private cancelRequest(id: number) {
		const p = this.pending.get(id);
		if (!p) return;
		p.cancelled = true;
		this.worker.postMessage({ id: 0, type: 'cancel', target: id } satisfies WorkerRequest);
	}

	/**
	 * `paced`: the engine's paced mode as asked (?paced=1 or 0), null for its choice; `mobile`: the
	 * page knows the device is a phone or tablet (an iPad names itself a Mac).
	 */
	configure(modelBase: string | null, paced: boolean | null = null, mobile = false) {
		return this.call<null>({ type: 'configure', modelBase, paced, mobile });
	}

	probe(engine: BackendId, onEvent?: (e: PipelineEvent) => void) {
		return this.call<{ engine: BackendId }>({ type: 'probe', engine }, onEvent, 'page');
	}

	/** `signal`: cancels this plan alone; without one, cancel() does. */
	plan(
		selection: Selection,
		request: GenerateRequest,
		onEvent?: (e: PipelineEvent) => void,
		signal?: AbortSignal
	) {
		return this.call<PlanResult>({ type: 'plan', selection, request }, onEvent, signal ?? 'page');
	}

	generate(
		selection: Selection,
		request: GenerateRequest,
		onEvent?: (e: PipelineEvent) => void,
		abcIds?: number[]
	) {
		return this.call<GenerateResult>(
			{ type: 'generate', selection, request, abcIds },
			onEvent,
			'page'
		);
	}

	/** The studio's jobs (edit-types.ts), plain data as every message: each has its own signal. */
	music(job: MusicJob, onEvent?: (e: PipelineEvent) => void, signal?: AbortSignal) {
		return this.call<MusicResult>({ type: 'music', job }, onEvent, signal);
	}

	render(job: RenderJob, onEvent?: (e: PipelineEvent) => void, signal?: AbortSignal) {
		const known = job.window?.known;
		if (!known) return this.call<RenderResult>({ type: 'render', job }, onEvent, signal);
		// a copy of just these latents to hand over: the caller's are often a view of the whole song's
		const copy = known.slice();
		return this.call<RenderResult>(
			{ type: 'render', job: { ...job, window: { ...job.window!, known: copy } } },
			onEvent,
			signal,
			[copy.buffer]
		);
	}

	release() {
		return this.call<null>({ type: 'release' });
	}

	/** Cancel the old page's running (or queued) plan / generation, never a job with a signal. */
	cancel() {
		if (this.active !== null) this.cancelRequest(this.active);
	}

	terminate() {
		this.fail(new Error('The engine was stopped.'));
	}
}

/** WebGPU availability, checked on the main thread before starting an engine. */
export async function checkWebGPU(): Promise<{
	ok: boolean;
	reason?: string;
	adapter?: string;
	/** Its GPU computes in 16-bit floats: some models have a smaller file for those. */
	halfFloats?: boolean;
}> {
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
		adapter: [info?.vendor, info?.architecture, info?.description].filter(Boolean).join(' · '),
		halfFloats: adapter.features.has('shader-f16')
	};
}
