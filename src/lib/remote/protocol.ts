// The remote server's HTTP API (backend/), shared by the page and the server.
//
//   GET    /api/info               RemoteInfo: the queue and what the server runs
//   GET    /api/challenge          Challenge: a proof-of-work puzzle (see pow.ts)
//   POST   /api/jobs               JobBody → JobCreated (201) or ApiError
//   GET    /api/jobs/:id/events    Server-sent events, one RemoteEvent (JSON) per message;
//                                  ?after=<seq> (or Last-Event-ID) skips what was already seen
//   GET    /api/jobs/:id/audio     The take's WAV (24-bit, 48 kHz stereo), once it is done
//   DELETE /api/jobs/:id           Cancel (queued or running)
//
// A job id is a random UUID that only its creator learns: it is the key to its events, its audio
// and its cancellation. One unfinished job per client IP.

import type { DecoderId, ModelFamily } from '../yue2/backend';
import type { GenerateResult, PipelineEvent, PlanResult, Selection } from '../yue2/pipeline';
import type { GenerateRequest } from '../yue2/request';

export interface RemoteInfo {
	/** Jobs waiting for the GPU, not counting the one running. */
	waiting: number;
	/** A job is running now. */
	running: boolean;
	/** Waiting jobs the queue takes at most. */
	maxQueue: number;
	/** The server's GPU, when it has started one (e.g. "amd · rdna-3 · Radeon RX 7900 XTX"). */
	gpu: string | null;
	/** Weights the server runs, by model (webgpu-gguf ids, the default first). */
	models: Partial<Record<ModelFamily, string[]>>;
	/** Decoders the server runs, the default first. */
	decoders: DecoderId[];
	/** The stand-in engine is allowed (testing). */
	mock: boolean;
	/** Longest song, in seconds. */
	maxDuration: number;
	/** Most sound steps. */
	maxSteps: number;
}

export interface Challenge {
	challenge: string;
	/** Zero bits the hash must begin with. */
	bits: number;
}

export type JobKind = 'plan' | 'generate';

export interface JobBody {
	pow: { challenge: string; nonce: string };
	kind: JobKind;
	selection: Selection;
	request: GenerateRequest;
	/** Token ids of the score in request.abc, as planned earlier (generate only). */
	abcIds?: number[];
}

export interface JobCreated {
	id: string;
	/** Jobs ahead of this one (0: it starts now). */
	ahead: number;
}

/** Why a request was refused. */
export type ApiErrorCode =
	'bad-request' | 'pow' | 'ip-busy' | 'queue-full' | 'not-offered' | 'not-found' | 'forbidden';

export interface ApiError {
	error: string;
	code: ApiErrorCode;
}

/** A finished song without its audio (fetched from /audio) and latents (not sent). */
export type RemoteGenerateResult = Omit<GenerateResult, 'audio' | 'latents'> & {
	/** Size of the WAV in bytes. */
	wavBytes: number;
};

export type RemoteResult =
	{ kind: 'plan'; plan: PlanResult } | { kind: 'generate'; result: RemoteGenerateResult };

export type RemoteEvent =
	/** The job's place: `ahead` jobs before it, `waiting` in all. Sent when it changes. */
	| { type: 'queue'; ahead: number; waiting: number }
	/** The GPU took the job. */
	| { type: 'start' }
	/** The pipeline's own progress, as a local run reports it. */
	| { type: 'pipeline'; event: PipelineEvent }
	| { type: 'done'; result: RemoteResult }
	| { type: 'error'; message: string }
	| { type: 'cancelled' };
