// The page's side of the cloud: make a song on the cloud backend's GPU (backend/, reached through
// the site: protocol.ts), with the same progress events a local run reports.

import { CancelledError } from '../yue2/cancelled';
import type { PipelineEvent, Selection } from '../yue2/pipeline';
import { solvePow } from './pow';
import { readEvents } from './sse';
import type {
	ApiError,
	ApiErrorCode,
	Challenge,
	JobBody,
	JobCreated,
	RemoteEvent,
	RemoteInfo,
	RemoteResult
} from './protocol';

/** Why a remote run could not go on (the page translates it by its code). */
export class RemoteError extends Error {
	constructor(
		message: string,
		readonly code: ApiErrorCode | 'unreachable' | 'lost',
		options?: ErrorOptions
	) {
		super(message, options);
	}
}

/** How the client makes its requests (fetch, or a stand-in that adds headers in tests). */
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface RemoteHandlers {
	/** The job's place in the queue: `ahead` jobs before it, `waiting` in all. */
	onQueue(ahead: number, waiting: number): void;
	/** The server's GPU took the job. */
	onStart(): void;
	onEvent(e: PipelineEvent): void;
}

/**
 * Reconnections of the event stream in a row before the run is given up: about 90 s, enough for
 * the site to be deployed again (it restarts) and the backend to connect to it again. The job
 * waits on the backend meanwhile.
 */
const MAX_RECONNECTS = 20;
/** The server pings every 15 s: a stream silent for this long is dead. */
const STALL_MS = 45_000;
/** Queueing a job: the request alone, no work behind it. */
const POST_TIMEOUT_MS = 30_000;
/** Tries at downloading a finished song's WAV. */
const AUDIO_ATTEMPTS = 4;

/**
 * What a selection runs as on the server: its own engine (WebGPU · GGUF) with the same model,
 * the same weights when the server has them (else its default) and the same decoder (likewise).
 * null when the server doesn't run the model.
 */
export function remoteSelection(sel: Selection, info: RemoteInfo): Selection | null {
	if (sel.engine === 'mock') return info.mock ? sel : null;
	const weights = info.models[sel.model];
	if (!weights?.length || !info.decoders.length) return null;
	return {
		engine: 'webgpu-gguf',
		model: sel.model,
		weights:
			sel.engine === 'webgpu-gguf' && weights.includes(sel.weights) ? sel.weights : weights[0],
		decoder: info.decoders.includes(sel.decoder) ? sel.decoder : info.decoders[0]
	};
}

function sleep(ms: number, signal?: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const t = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(t);
				reject(new CancelledError());
			},
			{ once: true }
		);
	});
}

export class RemoteClient {
	/**
	 * `base`: where the API is ('' on the site itself, which serves it under /api); `fetcher`: how
	 * requests are made (tests set headers through it).
	 */
	constructor(
		readonly base: string,
		private fetcher: Fetcher = (input, init) => fetch(input, init)
	) {}

	private async fetch(path: string, init: RequestInit = {}, signal?: AbortSignal) {
		let res: Response;
		try {
			res = await this.fetcher(this.base + path, { ...init, signal });
		} catch (e) {
			if (signal?.aborted) throw new CancelledError();
			// the network error stays the cause: its text may name an address
			throw new RemoteError('Can’t reach the cloud.', 'unreachable', { cause: e });
		}
		if (!res.ok) {
			let body: Partial<ApiError> = {};
			try {
				body = (await res.json()) as Partial<ApiError>;
			} catch {
				/* not our JSON: a proxy's page */
			}
			throw new RemoteError(
				body.error ?? `The cloud answered HTTP ${res.status}.`,
				body.code ?? (res.status >= 500 ? 'unreachable' : 'bad-request')
			);
		}
		return res;
	}

	private async json<T>(path: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
		return (await (await this.fetch(path, init, signal)).json()) as T;
	}

	info(signal?: AbortSignal): Promise<RemoteInfo> {
		return this.json<RemoteInfo>('/api/info', { cache: 'no-store' }, signal);
	}

	/** Stop a job (fire and forget; keepalive lets it leave with a closing page). */
	cancel(id: string) {
		void this.fetcher(`${this.base}/api/jobs/${encodeURIComponent(id)}`, {
			method: 'DELETE',
			keepalive: true
		}).catch(() => {});
	}

	/**
	 * Queue a job and follow it to its end: the proof of work, the queue, the run. `onCreated`
	 * gets the job's id (to cancel it when the page closes). A song comes with its WAV.
	 */
	async run(
		job: Omit<JobBody, 'pow'>,
		h: RemoteHandlers,
		signal?: AbortSignal,
		onCreated?: (id: string) => void
	): Promise<{ result: RemoteResult; wav: Blob | null }> {
		const ch = await this.json<Challenge>('/api/challenge', { cache: 'no-store' }, signal);
		let nonce: string;
		try {
			nonce = await solvePow(ch.challenge, ch.bits, signal);
		} catch (e) {
			if (signal?.aborted) throw new CancelledError();
			throw e;
		}
		const body: JobBody = { ...job, pow: { challenge: ch.challenge, nonce } };
		// The request is not cut off by a cancel: the server may have made the job already, and
		// only its id lets the page stop it. It has a time limit of its own instead.
		let created: JobCreated;
		try {
			created = await this.json<JobCreated>(
				'/api/jobs',
				{
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(body)
				},
				AbortSignal.timeout(POST_TIMEOUT_MS)
			);
		} catch (e) {
			// the time limit, not the visitor, stopped it
			if (e instanceof CancelledError)
				throw new RemoteError('Can’t reach the cloud.', 'unreachable', { cause: e });
			throw e;
		}
		onCreated?.(created.id);
		try {
			signal?.throwIfAborted();
			h.onQueue(created.ahead, created.ahead);
			const result = await this.follow(created.id, h, signal);
			const wav = result.kind === 'generate' ? await this.audio(created.id, signal) : null;
			return { result, wav };
		} catch (e) {
			// whatever stopped the page following the job, stop the job too (it may be running still,
			// holding the visitor's one place; a job that is over answers 404, which is fine)
			this.cancel(created.id);
			if (signal?.aborted) throw new CancelledError();
			throw e;
		}
	}

	/** A finished song's WAV, tried again after a network failure (it stays on the server a while). */
	private async audio(id: string, signal?: AbortSignal): Promise<Blob> {
		for (let attempt = 1; ; attempt++) {
			try {
				const res = await this.fetch(`/api/jobs/${id}/audio`, {}, signal);
				return new Blob([await res.arrayBuffer()], { type: 'audio/wav' });
			} catch (e) {
				if (signal?.aborted) throw new CancelledError();
				// the server refused it (expired, unknown): no use asking again
				const network = !(e instanceof RemoteError) || e.code === 'unreachable';
				if (!network || attempt >= AUDIO_ATTEMPTS)
					throw e instanceof RemoteError
						? e
						: new RemoteError('Lost the connection to the cloud.', 'unreachable', {
								cause: e
							});
				await sleep(1000 * 2 ** (attempt - 1), signal);
			}
		}
	}

	/** Read the job's events until its end, reconnecting (and resuming) when the stream drops. */
	private async follow(id: string, h: RemoteHandlers, signal?: AbortSignal): Promise<RemoteResult> {
		let after = -1;
		let failures = 0;
		for (;;) {
			if (signal?.aborted) throw new CancelledError();
			// one connection: stopped by the caller, or by the watchdog when it goes silent
			const conn = new AbortController();
			const stop = () => conn.abort();
			signal?.addEventListener('abort', stop, { once: true });
			let watchdog = setTimeout(stop, STALL_MS);
			const alive = () => {
				clearTimeout(watchdog);
				watchdog = setTimeout(stop, STALL_MS);
			};
			let end: RemoteEvent | null = null;
			try {
				const res = await this.fetcher(`${this.base}/api/jobs/${id}/events?after=${after}`, {
					signal: conn.signal,
					cache: 'no-store'
				});
				if (res.status === 404)
					throw new RemoteError(
						'The cloud no longer has this song (it may have restarted).',
						'lost'
					);
				if (res.ok && res.body) {
					for await (const { id: seq, data } of readEvents(res.body, alive)) {
						failures = 0;
						if (seq !== undefined && Number.isFinite(seq)) after = seq;
						const ev = JSON.parse(data) as RemoteEvent;
						if (ev.type === 'queue') h.onQueue(ev.ahead, ev.waiting);
						else if (ev.type === 'start') h.onStart();
						else if (ev.type === 'pipeline') h.onEvent(ev.event);
						else {
							end = ev;
							break;
						}
					}
				}
			} catch (e) {
				if (e instanceof RemoteError) throw e;
				if (signal?.aborted) throw new CancelledError();
				// a dropped or stalled connection: try again below
			} finally {
				clearTimeout(watchdog);
				signal?.removeEventListener('abort', stop);
				conn.abort();
			}
			if (end?.type === 'done') return end.result;
			if (end?.type === 'error') throw new Error(end.message);
			if (end?.type === 'cancelled') {
				if (signal?.aborted) throw new CancelledError();
				throw new RemoteError('The cloud dropped this song.', 'lost');
			}
			if (++failures > MAX_RECONNECTS)
				throw new RemoteError('Lost the connection to the cloud.', 'unreachable');
			await sleep(Math.min(1000 * failures, 5000), signal);
		}
	}
}
