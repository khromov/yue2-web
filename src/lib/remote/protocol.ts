// The remote server's HTTP API (backend/), shared by the page and the server.
//
//   GET    /api/info               RemoteInfo: the queue and what the server runs
//   GET    /api/challenge          Challenge: a proof-of-work puzzle (see pow.ts)
//   POST   /api/jobs               JobBody → JobCreated (201) or ApiError
//   GET    /api/jobs/:id/events    Server-sent events, one RemoteEvent (JSON) per message;
//                                  ?after=<seq> (or Last-Event-ID) skips what was already seen
//   GET    /api/jobs/:id/audio     Once it is done: a song's WAV (24-bit, 48 kHz stereo, finished
//                                  as the page finishes a take), or a render's sound as decoded:
//                                  float32 little-endian, planar stereo, 48 kHz, no header
//   GET    /api/jobs/:id/latents   A render's latents: float32 little-endian, [frames, 64]
//   DELETE /api/jobs/:id           Cancel (queued or running)
//   POST   /api/release            Free the GPU's memory until the next job: only for a page on the
//                                  server's own machine, when the server runs with LOCAL=1. The
//                                  answer comes once it is free (204); 202 when a job goes on
//                                  having it for long: then it is freed at that job's end
//
// Four kinds of job. `plan` and `generate` are the old page's: a score, a finished song. `music`
// and `render` are the studio's operations (yue2/edit-types.ts).
//
// A job id is a random UUID that only its creator learns: it is the key to its events, its audio
// and its cancellation. One unfinished job per client IP.

import type { DecoderId, ModelFamily } from '../yue2/backend';
import type { MusicJob, MusicResult, RenderJob, RenderResult } from '../yue2/edit-types';
import type {
	EngineFallback,
	GenerateResult,
	PipelineEvent,
	PlanResult,
	Selection
} from '../yue2/pipeline';
import type { GenerateRequest } from '../yue2/request';

/** What runs the jobs: the app's own WebGPU engine on the server's GPU, or the Blood engine. */
export type ServerEngineId = 'webgpu' | 'blood';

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
	// The rest is absent on a server from before the studio.
	/** Which engine it runs. Either one is asked for webgpu-gguf selections: they name the files. */
	engine?: ServerEngineId;
	/** The kinds of job it takes (absent: plan and generate). */
	kinds?: JobKind[];
	/** Another engine works in place of its own, since the last job that found it so. */
	fallback?: EngineFallback;
	/** It can make one style tag or line stronger or weaker (MusicJob.emphasis): either engine does. */
	emphasis?: boolean;
	/** The page asking is on the server's own machine, and the server is set up for that (LOCAL). */
	local?: boolean;
}

export interface Challenge {
	challenge: string;
	/** Zero bits the hash must begin with. */
	bits: number;
}

export type JobKind = 'plan' | 'generate' | 'music' | 'render';

/** The old page's jobs: a score, or a whole song. */
export interface SongJob {
	kind: 'plan' | 'generate';
	selection: Selection;
	request: GenerateRequest;
	/** Token ids of the score in request.abc, as planned earlier (generate only). */
	abcIds?: number[];
}

export type RemoteMusicJob = { kind: 'music' } & MusicJob;

/** A RenderWindow as it travels (codec.ts). */
export interface RemoteWindow {
	from: number;
	to: number;
	/** Always said: the server cuts it at the song's ends, as the pipeline does. */
	margin: number;
	/**
	 * The known latents of the margins alone, base64 of float32 little-endian: the frames before
	 * the window, then those after it. The frames inside are ignored anyway, and without them the
	 * body stays small however long the window is.
	 */
	known?: string;
}

export type RemoteRenderJob = { kind: 'render' } & Omit<RenderJob, 'window'> & {
		window?: RemoteWindow;
	};

export type RemoteJob = SongJob | RemoteMusicJob | RemoteRenderJob;

export type JobBody = RemoteJob & { pow: { challenge: string; nonce: string } };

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

/** A finished render without its sound (/audio) and its latents (/latents). */
export type RemoteRenderResult = Omit<RenderResult, 'audio' | 'latents'> & {
	/** Sizes of the two downloads in bytes. */
	audioBytes: number;
	latentBytes: number;
};

export type RemoteSongResult =
	{ kind: 'plan'; plan: PlanResult } | { kind: 'generate'; result: RemoteGenerateResult };

export type RemoteResult =
	| RemoteSongResult
	| { kind: 'music'; result: MusicResult }
	| { kind: 'render'; result: RemoteRenderResult };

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
