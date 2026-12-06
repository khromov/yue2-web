/// <reference lib="webworker" />
// The engine worker: owns the GPU device, the backend, the tokenizer and the pipeline, so the
// page stays responsive while a song is made. Protocol: see client.ts.

import { ENGINES } from '../engines';
import type { BackendId } from './backend';
import { setModelBaseOverride } from './models';
import { Session, generate, planScore, type PipelineEvent, type Selection } from './pipeline';
import type { GenerateRequest } from './request';

export type WorkerRequest =
	| { id: number; type: 'configure'; modelBase: string | null }
	| { id: number; type: 'probe'; engine: BackendId }
	| { id: number; type: 'plan'; selection: Selection; request: GenerateRequest }
	| {
			id: number;
			type: 'generate';
			selection: Selection;
			request: GenerateRequest;
			abcIds?: number[];
	  }
	| { id: number; type: 'cancel' }
	| { id: number; type: 'release' };

export type WorkerResponse =
	| { id: number; type: 'event'; event: PipelineEvent }
	| { id: number; type: 'result'; result: unknown }
	| { id: number; type: 'error'; message: string; aborted: boolean };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const session = new Session((id) => ENGINES[id].create());
let current: AbortController | null = null;
let queue: Promise<void> = Promise.resolve();

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
	scope.postMessage(msg, transfer);
}

async function handle(msg: WorkerRequest) {
	const emit = (event: PipelineEvent) => post({ id: msg.id, type: 'event', event });
	switch (msg.type) {
		case 'configure':
			setModelBaseOverride(msg.modelBase);
			return null;
		case 'probe': {
			const backend = await session.useEngine(msg.engine, emit);
			return { engine: backend.id };
		}
		case 'plan':
			return planScore(session, msg.selection, msg.request, emit, current?.signal);
		case 'generate':
			return generate(session, msg.selection, msg.request, emit, current?.signal, {
				abcIds: msg.abcIds
			});
		case 'release':
			await session.release(['ar', 'nar', 'vae']);
			await session.backend?.kvFree();
			return null;
	}
}

scope.onmessage = (e: MessageEvent<WorkerRequest>) => {
	const msg = e.data;
	if (msg.type === 'cancel') {
		current?.abort();
		return;
	}
	// Requests run one at a time, in order
	queue = queue.then(async () => {
		current = new AbortController();
		try {
			const result = await handle(msg);
			const transfer: Transferable[] = [];
			if (result && typeof result === 'object' && 'audio' in result) {
				const r = result as { audio: Float32Array; latents: Float32Array };
				transfer.push(r.audio.buffer, r.latents.buffer);
			}
			post({ id: msg.id, type: 'result', result }, transfer);
		} catch (err) {
			const aborted = current?.signal.aborted ?? false;
			const message = aborted ? 'Cancelled.' : err instanceof Error ? err.message : String(err);
			if (!aborted) console.error(err);
			post({ id: msg.id, type: 'error', message, aborted });
		} finally {
			current = null;
		}
	});
};
