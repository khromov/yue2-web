/// <reference lib="webworker" />
// The engine worker: owns the GPU device, the backend, the tokenizer and the pipeline, so the
// page stays responsive while a song is made. Protocol: see client.ts.

import { ENGINES } from '../engines';
import type { BackendId } from './backend';
import { renderSound, writeMusic } from './edit';
import type { MusicJob, RenderJob } from './edit-types';
import { getModelBaseOverride, setModelBaseOverride } from './models';
import { Session, generate, planScore, type PipelineEvent, type Selection } from './pipeline';
import type { GenerateRequest } from './request';

export type WorkerRequest =
	| {
			id: number;
			type: 'configure';
			modelBase: string | null;
			paced?: boolean | null;
			mobile?: boolean;
	  }
	| { id: number; type: 'probe'; engine: BackendId }
	| { id: number; type: 'plan'; selection: Selection; request: GenerateRequest }
	| {
			id: number;
			type: 'generate';
			selection: Selection;
			request: GenerateRequest;
			abcIds?: number[];
	  }
	/** The studio's operations (edit.ts). */
	| { id: number; type: 'music'; job: MusicJob }
	| { id: number; type: 'render'; job: RenderJob }
	/**
	 * Cancel request `target`: a running one stops, a queued one is answered at once and never
	 * starts. Without a target, whatever runs now.
	 */
	| { id: number; type: 'cancel'; target?: number }
	| { id: number; type: 'release' };

export type WorkerResponse =
	| { id: number; type: 'event'; event: PipelineEvent }
	| { id: number; type: 'result'; result: unknown }
	| { id: number; type: 'error'; message: string; aborted: boolean };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const session = new Session((id) => {
	if (!Object.hasOwn(ENGINES, id)) throw new Error(`Unknown engine “${id}”.`);
	return ENGINES[id].create();
});
/** The request running now and its controller. */
let current: { id: number; controller: AbortController } | null = null;
/** Requests waiting for their turn. One cancelled before it leaves this set, and is not run. */
const waiting = new Set<number>();
let queue: Promise<void> = Promise.resolve();

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
	scope.postMessage(msg, transfer);
}

async function handle(msg: WorkerRequest, signal: AbortSignal) {
	const emit = (event: PipelineEvent) => post({ id: msg.id, type: 'event', event });
	switch (msg.type) {
		case 'configure': {
			session.setPacing(msg.paced ?? null, msg.mobile ?? false);
			if (msg.modelBase !== getModelBaseOverride()) {
				// Weights, tokenizer and residency came from the old source: start over
				setModelBaseOverride(msg.modelBase);
				await session.dispose();
				session.tokenizer = null;
			}
			return null;
		}
		case 'probe': {
			const backend = await session.useEngine(msg.engine, emit);
			return { engine: backend.id };
		}
		case 'plan':
			return planScore(session, msg.selection, msg.request, emit, signal);
		case 'generate':
			return generate(session, msg.selection, msg.request, emit, signal, {
				abcIds: msg.abcIds
			});
		case 'music':
			return writeMusic(session, msg.job, emit, signal);
		case 'render':
			return renderSound(session, msg.job, emit, signal);
		case 'release':
			await session.release(['ar', 'nar', 'vae']);
			await session.backend?.kvFree();
			return null;
	}
}

scope.onmessage = (e: MessageEvent<WorkerRequest>) => {
	const msg = e.data;
	if (msg.type === 'cancel') {
		const target = msg.target ?? current?.id;
		if (target === undefined) return;
		if (current?.id === target) current.controller.abort();
		else if (waiting.delete(target))
			post({ id: target, type: 'error', message: 'Cancelled.', aborted: true });
		return;
	}
	// Requests run one at a time, in order
	waiting.add(msg.id);
	queue = queue.then(async () => {
		if (!waiting.delete(msg.id)) return;
		const controller = new AbortController();
		current = { id: msg.id, controller };
		try {
			const result = await handle(msg, controller.signal);
			// A run cancelled at its very end still reports a cancellation, never a result
			controller.signal.throwIfAborted();
			const transfer: Transferable[] = [];
			if (result && typeof result === 'object' && 'audio' in result) {
				const r = result as { audio: Float32Array; latents: Float32Array };
				transfer.push(r.audio.buffer, r.latents.buffer);
			}
			post({ id: msg.id, type: 'result', result }, transfer);
		} catch (err) {
			const aborted = controller.signal.aborted;
			let message = aborted ? 'Cancelled.' : err instanceof Error ? err.message : String(err);
			if (!message) message = 'Unknown error.';
			if (!aborted) console.error(err);
			if (session.backend?.lost) {
				message += ' The GPU device was lost; the engine restarts on the next run.';
				await session.dispose();
			}
			post({ id: msg.id, type: 'error', message, aborted });
		} finally {
			current = null;
		}
	});
};
