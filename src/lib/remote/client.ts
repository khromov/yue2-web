// The page's side of the remote server (backend/): make a song, or do a job of the studio's, on
// the server's GPU, with the same progress events a local run reports. Protocol: protocol.ts.

import type { StemKind } from '../studio/model';
import type { SplitterId } from '../studio/separation/catalog';
import { isLoopback } from '../yue2/models';
import { CancelledError } from '../yue2/cancelled';
import type { MusicJob, MusicResult, RenderJob, RenderResult } from '../yue2/edit-types';
import type { PipelineEvent, Selection } from '../yue2/pipeline';
import type { GenerateRequest } from '../yue2/request';
import { packRender } from './codec';
import { solvePow } from './pow';
import type {
	ApiError,
	ApiErrorCode,
	Challenge,
	JobBody,
	JobCreated,
	RemoteEvent,
	RemoteInfo,
	RemoteJob,
	RemoteResult,
	RemoteSongResult,
	SongJob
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

/** Reconnections of the event stream in a row before the run is given up. */
const MAX_RECONNECTS = 8;
/** The server pings every 15 s: a stream silent for this long is dead. */
const STALL_MS = 45_000;
/** Queueing a job: the request alone, no work behind it. */
const POST_TIMEOUT_MS = 30_000;
/** Tries at downloading a finished job's sound. */
const DOWNLOAD_ATTEMPTS = 4;

/** Name of the <meta> a server puts into the pages it serves itself (SERVE_SITE). */
export const SERVER_META = 'yue2-server';

/** The server this very page came from, when it is one that makes songs. */
function servingServer(): string | null {
	if (typeof document === 'undefined') return null;
	return document.querySelector(`meta[name="${SERVER_META}"]`) ? location.origin : null;
}

/**
 * The remote server this page uses: a `?remote=` link to a server on this machine (development,
 * as `?models=` is), else the server the page came from, else the one the site was built with
 * (VITE_REMOTE_SERVER), else none.
 */
export function remoteServer(search: string, built: string | undefined): string | null {
	let url: string | null = null;
	try {
		const q = new URLSearchParams(search).get('remote');
		if (q && isLoopback(q)) url = q;
	} catch {
		/* not a query string */
	}
	url ??= servingServer() ?? (built?.trim() || null);
	if (!url) return null;
	try {
		const u = new URL(url);
		if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
	} catch {
		return null;
	}
	return url.replace(/\/+$/, '');
}

/**
 * What a selection runs as on the server: named as the WebGPU · GGUF engine has it, with the same model,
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

/** Server-sent events of a response body: `onChunk` runs on every chunk (pings included). */
async function* readEvents(
	body: ReadableStream<Uint8Array>,
	onChunk: () => void
): AsyncGenerator<{ id?: number; data: string }> {
	const reader = body.getReader();
	const text = new TextDecoder();
	let buf = '';
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			onChunk();
			buf += text.decode(value, { stream: true });
			let end: number;
			while ((end = buf.indexOf('\n\n')) >= 0) {
				const block = buf.slice(0, end);
				buf = buf.slice(end + 2);
				let id: number | undefined;
				const data: string[] = [];
				for (const line of block.split('\n')) {
					if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
					else if (line.startsWith('id:')) id = Number(line.slice(3).trim());
				}
				if (data.length) yield { id, data: data.join('\n') };
			}
		}
	} finally {
		reader.cancel().catch(() => {});
	}
}

const SOUND = { 'Content-Type': 'application/octet-stream' };

/**
 * A sound as the body of a request: its own bytes, not all that lies behind the view. A Blob: for the array of
 * a short song Chrome takes 4 s, with the page standing still, and for that of a very long one minutes at least.
 */
const bodyOf = (audio: Float32Array) => new Blob([audio as Float32Array<ArrayBuffer>]);

/** The server ended the job with another kind's result: not a server this page knows. */
const unexpected = () => new RemoteError('The remote server sent something else.', 'lost');

/** A studio job brings its tokens itself: the request's own would only fill the body. */
function withoutTokens(request: GenerateRequest): GenerateRequest {
	const r = { ...request };
	delete r.semanticTokens;
	return r;
}

export class RemoteClient {
	/** `fetcher`: how requests are made (tests set headers through it). */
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
			// the network error stays the cause: its text may name the server's address
			throw new RemoteError('Can’t reach the remote server.', 'unreachable', { cause: e });
		}
		if (!res.ok) {
			let body: Partial<ApiError> = {};
			try {
				body = (await res.json()) as Partial<ApiError>;
			} catch {
				/* not our JSON: a proxy's page */
			}
			throw new RemoteError(
				body.error ?? `The remote server answered HTTP ${res.status}.`,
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

	/** Stop a job, or drop what it made (fire and forget; keepalive lets it leave with a closing page). */
	cancel(id: string) {
		void this.fetcher(`${this.base}/api/jobs/${encodeURIComponent(id)}`, {
			method: 'DELETE',
			keepalive: true
		}).catch(() => {});
	}

	/**
	 * Free the memory of the server's GPU until the next job (LOCAL servers only). Resolves once it
	 * is free: a job cancelled just before may hold it for some seconds. Behind a job that goes on it
	 * waits 25 s at most, and the memory is freed when that one is over.
	 */
	async release(signal?: AbortSignal): Promise<void> {
		await this.fetch('/api/release', { method: 'POST' }, signal);
	}

	/**
	 * Queue a score or a song and follow it to its end: the proof of work, the queue, the run.
	 * `onCreated` gets the job's id (to cancel it when the page closes). A song comes with its WAV.
	 */
	run(
		job: SongJob,
		h: RemoteHandlers,
		signal?: AbortSignal,
		onCreated?: (id: string) => void
	): Promise<{ result: RemoteSongResult; wav: Blob | null }> {
		return this.queue(job, h, signal, onCreated, async (id, result) => {
			if (result.kind !== 'plan' && result.kind !== 'generate') throw unexpected();
			const wav =
				result.kind === 'generate'
					? new Blob([await this.download(id, 'audio', null, signal)], { type: 'audio/wav' })
					: null;
			return { result, wav };
		});
	}

	/** Write music tokens (the studio's `music`), queued and followed as run() does. */
	music(
		job: MusicJob,
		h: RemoteHandlers,
		signal?: AbortSignal,
		onCreated?: (id: string) => void
	): Promise<MusicResult> {
		const body = { kind: 'music' as const, ...job, request: withoutTokens(job.request) };
		return this.queue(body, h, signal, onCreated, async (_id, result) => {
			if (result.kind !== 'music') throw unexpected();
			return result.result;
		});
	}

	/** Paint the sound of music tokens (the studio's `render`): the samples as they were decoded. */
	async render(
		job: RenderJob,
		h: RemoteHandlers,
		signal?: AbortSignal,
		onCreated?: (id: string) => void
	): Promise<RenderResult> {
		const body = packRender({ ...job, request: withoutTokens(job.request) });
		return this.queue(body, h, signal, onCreated, async (id, result) => {
			if (result.kind !== 'render') throw unexpected();
			const { audioBytes, latentBytes, ...rest } = result.result;
			const latents = await this.download(id, 'latents', latentBytes, signal);
			const audio = await this.download(id, 'audio', audioBytes, signal);
			return { ...rest, audio: new Float32Array(audio), latents: new Float32Array(latents) };
		});
	}

	/** Take a sound apart (planar stereo, 48 kHz), queued and followed as run() does. */
	split(
		audio: Float32Array,
		splitter: SplitterId,
		h: RemoteHandlers,
		signal?: AbortSignal,
		onCreated?: (id: string) => void
	): Promise<{ kind: StemKind; audio: Float32Array }[]> {
		const post = (proof: string) =>
			this.json<JobCreated>(
				`/api/jobs/split?splitter=${encodeURIComponent(splitter)}&${proof}`,
				{ method: 'POST', headers: SOUND, body: bodyOf(audio) },
				// a request with a sound takes as long as the line needs: only the visitor stops it
				signal
			);
		return this.queue(post, h, signal, onCreated, async (id, result) => {
			if (result.kind !== 'split') throw unexpected();
			const { stems, bytes } = result.result;
			const out: { kind: StemKind; audio: Float32Array }[] = [];
			for (const kind of stems)
				out.push({
					kind,
					audio: new Float32Array(await this.download(id, `stems/${kind}`, bytes, signal))
				});
			// hundreds of megabytes for a long song: they needn't wait there for their time to run out
			this.cancel(id);
			return out;
		});
	}

	/** How high a sound is (one channel, 16 kHz): Hz for every 256 samples, and how sure each is. */
	async hear(
		audio: Float32Array,
		signal?: AbortSignal
	): Promise<{ hz: Float32Array; sure: Float32Array }> {
		const proof = await this.proof(signal);
		const res = await this.fetch(
			`/api/hear?${proof}`,
			{ method: 'POST', headers: SOUND, body: bodyOf(audio) },
			signal
		);
		const heard = new Float32Array(await res.arrayBuffer());
		const frames = heard.length / 2;
		if (!frames || frames !== Math.max(1, Math.floor(audio.length / 256))) throw unexpected();
		return { hz: heard.subarray(0, frames), sure: heard.subarray(frames) };
	}

	/** The proof of work, as the address of a request has it whose body is a sound. */
	private async proof(signal?: AbortSignal): Promise<string> {
		const { challenge, nonce } = await this.solve(signal);
		return new URLSearchParams({ challenge, nonce }).toString();
	}

	private async solve(signal?: AbortSignal): Promise<JobBody['pow']> {
		const ch = await this.json<Challenge>('/api/challenge', { cache: 'no-store' }, signal);
		try {
			return { challenge: ch.challenge, nonce: await solvePow(ch.challenge, ch.bits, signal) };
		} catch (e) {
			if (signal?.aborted) throw new CancelledError();
			throw e;
		}
	}

	/** Queue a job, follow it to its end and `fetch` what it made. `job`: or how it is posted. */
	private async queue<T>(
		job: RemoteJob | ((proof: string) => Promise<JobCreated>),
		h: RemoteHandlers,
		signal: AbortSignal | undefined,
		onCreated: ((id: string) => void) | undefined,
		fetch: (id: string, result: RemoteResult) => Promise<T>
	): Promise<T> {
		let created: JobCreated;
		if (typeof job === 'function') created = await job(await this.proof(signal));
		else created = await this.post({ ...job, pow: await this.solve(signal) });
		onCreated?.(created.id);
		try {
			signal?.throwIfAborted();
			h.onQueue(created.ahead, created.ahead);
			return await fetch(created.id, await this.follow(created.id, h, signal));
		} catch (e) {
			// whatever stopped the page following the job, stop the job too (it may be running still,
			// holding the visitor's one place; of a job that is over, what it made goes)
			this.cancel(created.id);
			if (signal?.aborted) throw new CancelledError();
			throw e;
		}
	}

	private async post(body: JobBody): Promise<JobCreated> {
		// The request is not cut off by a cancel: the server may have made the job already, and
		// only its id lets the page stop it. It has a time limit of its own instead.
		try {
			return await this.json<JobCreated>(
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
				throw new RemoteError('Can’t reach the remote server.', 'unreachable', { cause: e });
			throw e;
		}
	}

	/**
	 * What a finished job made, tried again after a network failure (it stays on the server a
	 * while). `bytes`: its size, when the server said it: anything else is a broken download.
	 */
	private async download(
		id: string,
		what: 'audio' | 'latents' | `stems/${StemKind}`,
		bytes: number | null,
		signal?: AbortSignal
	): Promise<ArrayBuffer> {
		for (let attempt = 1; ; attempt++) {
			try {
				const res = await this.fetch(`/api/jobs/${id}/${what}`, {}, signal);
				const data = await res.arrayBuffer();
				if (bytes !== null && data.byteLength !== bytes)
					throw new Error(`Got ${data.byteLength} of ${bytes} bytes.`);
				return data;
			} catch (e) {
				if (signal?.aborted) throw new CancelledError();
				// the server refused it (expired, unknown): no use asking again
				const network = !(e instanceof RemoteError) || e.code === 'unreachable';
				if (!network || attempt >= DOWNLOAD_ATTEMPTS)
					throw e instanceof RemoteError
						? e
						: new RemoteError('Lost the connection to the remote server.', 'unreachable', {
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
						'The server no longer has this song (it may have restarted).',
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
				throw new RemoteError('The server dropped this song.', 'lost');
			}
			if (++failures > MAX_RECONNECTS)
				throw new RemoteError('Lost the connection to the remote server.', 'unreachable');
			await sleep(Math.min(1000 * failures, 5000), signal);
		}
	}
}
