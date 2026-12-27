// The queue: jobs wait in order for the one GPU, one unfinished job per client.
//
// Each job keeps a short history of what it reported, for the event streams (SSE) that watch it:
// a stream that connects late, or again after a dropped connection, gets the history first.
// Progress reports (a token, a downloaded chunk, the score so far) replace the previous one of
// their kind since the last stage change, so the history stays a few dozen entries long, and they
// reach the streams at most every PROGRESS_MS.

import { join } from 'node:path';
import type { JobKind, RemoteEvent, RemoteResult } from '../../src/lib/remote/protocol';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import type { Config } from './config';
import { RunError, type EngineHost } from './engine-host';
import type { JobSpec } from './request';
import { removeFolder, resultFile, type ResultFile, type ResultPart } from './results';
import { Gate } from './sounds';

const PROGRESS_MS = 250;
/** How long a failed or cancelled job is kept for a late event stream (nothing to download). */
const FAILED_TTL_MS = 60_000;

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** seq is null for events that are not part of the history (queue places). */
export type Listener = (seq: number | null, event: RemoteEvent) => void;

interface Entry {
	seq: number;
	event: RemoteEvent;
	/** Progress of one kind: replaced by the next of its kind (see push). */
	key: string | null;
}

export const isTerminal = (e: RemoteEvent) =>
	e.type === 'done' || e.type === 'error' || e.type === 'cancelled';

function progressKey(e: PipelineEvent): string | null {
	if (e.type === 'progress' || e.type === 'load') return `${e.type}:${e.stage}`;
	if (e.type === 'score') return 'score';
	if (e.type === 'split') return `split:${e.stage}`;
	return null;
}

export class Job {
	readonly id: string;
	status: JobStatus = 'queued';
	readonly createdAt = Date.now();
	startedAt = 0;
	finishedAt = 0;
	/** When the last listener left (the job starts with none). null while someone listens. */
	detachedAt: number | null = Date.now();
	result: RemoteResult | null = null;
	cancelRequested = false;
	queue: { ahead: number; waiting: number } = { ahead: 0, waiting: 0 };
	private history: Entry[] = [];
	private seq = 0;
	private listeners = new Set<Listener>();
	/** Progress not yet sent to the listeners, by kind. */
	private pending = new Map<string, Entry>();
	private flushTimer: Timer | null = null;

	readonly kind: JobKind;
	/** Where the engine puts what it makes (results.ts). */
	readonly folder: string;

	/** What to run; dropped once the job is over (it can hold a megabyte of tokens and latents). */
	spec: JobSpec | null;

	constructor(
		/** The client it counts against (one unfinished job each); null: no limit (this machine). */
		readonly ipKey: string | null,
		spec: JobSpec,
		resultsDir: string,
		/** Of a job whose folder is there already, with what it is about. */
		id: string = crypto.randomUUID()
	) {
		this.id = id;
		this.spec = spec;
		this.kind = spec.kind;
		this.folder = join(resultsDir, this.id);
	}

	/** What there is to download of it: null until it is done, and for a kind without any. */
	file(what: ResultPart): ResultFile | null {
		return this.status === 'done' ? resultFile(this.kind, what, this.folder) : null;
	}

	get finished(): boolean {
		return this.status === 'done' || this.status === 'failed' || this.status === 'cancelled';
	}

	push(event: RemoteEvent) {
		const key = event.type === 'pipeline' ? progressKey(event.event) : null;
		const entry: Entry = { seq: ++this.seq, event, key };
		if (key) {
			// replace the last report of this kind, unless a stage change or a log line came after it
			for (let i = this.history.length - 1; i >= 0; i--) {
				const e = this.history[i]!;
				if (!e.key) break;
				if (e.key === key) {
					this.history.splice(i, 1);
					break;
				}
			}
			this.history.push(entry);
			this.pending.set(key, entry);
			this.flushTimer ??= setTimeout(() => this.flush(), PROGRESS_MS);
			return;
		}
		this.history.push(entry);
		this.flush();
		this.emit(entry.seq, event);
	}

	private flush() {
		if (this.flushTimer) clearTimeout(this.flushTimer);
		this.flushTimer = null;
		const due = [...this.pending.values()].sort((a, b) => a.seq - b.seq);
		this.pending.clear();
		for (const e of due) this.emit(e.seq, e.event);
	}

	private emit(seq: number | null, event: RemoteEvent) {
		for (const f of this.listeners) f(seq, event);
	}

	setQueue(ahead: number, waiting: number) {
		if (this.queue.ahead === ahead && this.queue.waiting === waiting) return;
		this.queue = { ahead, waiting };
		this.emit(null, { type: 'queue', ahead, waiting });
	}

	/** Listen from history entry `after` on (-1: all of it). Returns the unsubscribe function. */
	subscribe(after: number, f: Listener): () => void {
		if (this.status === 'queued') f(null, { type: 'queue', ...this.queue });
		let last = after;
		for (const e of this.history) {
			if (e.seq <= after) continue;
			f(e.seq, e.event);
			last = Math.max(last, e.seq);
		}
		if (this.finished) return () => {};
		// a progress entry replayed just now is also still pending: never send one twice
		const listener: Listener = (seq, event) => {
			if (seq !== null && seq <= last) return;
			if (seq !== null) last = seq;
			f(seq, event);
		};
		this.listeners.add(listener);
		this.detachedAt = null;
		return () => {
			if (this.listeners.delete(listener) && this.listeners.size === 0)
				this.detachedAt = Date.now();
		};
	}

	get listening(): number {
		return this.listeners.size;
	}
}

export class Jobs {
	private jobs = new Map<string, Job>();
	private waiting: Job[] = [];
	private running: Job | null = null;
	/** The unfinished job of each client. */
	private byClient = new Map<string, Job>();
	/** Those whose sound is still arriving: they have their place already. */
	private arriving = new Gate(1, Infinity);

	constructor(
		private engine: EngineHost,
		private cfg: Config
	) {}

	get stats() {
		return { waiting: this.waiting.length, running: this.running !== null };
	}

	find(id: string): Job | undefined {
		return this.jobs.get(id);
	}

	/** Why a client can't have a job queued now; null: it can. */
	refuses(ipKey: string | null): 'ip-busy' | 'queue-full' | null {
		if (ipKey !== null && (this.byClient.has(ipKey) || this.arriving.has(ipKey))) return 'ip-busy';
		return this.waiting.length + this.arriving.size >= this.cfg.maxQueue ? 'queue-full' : null;
	}

	/** Keeps a client's place while its job arrives: how to give it back, or why there is none. */
	expect(ipKey: string | null): (() => void) | 'ip-busy' | 'queue-full' {
		return this.refuses(ipKey) ?? this.arriving.enter(ipKey);
	}

	/** Queue a job for client `ipKey` (one unfinished job each; null: a client with no limit). */
	add(ipKey: string | null, spec: JobSpec, id?: string): Job | 'ip-busy' | 'queue-full' {
		const no = this.refuses(ipKey);
		if (no) return no;
		const job = new Job(ipKey, spec, this.cfg.resultsDir, id);
		this.jobs.set(job.id, job);
		if (ipKey !== null) this.byClient.set(ipKey, job);
		this.waiting.push(job);
		this.places();
		console.log(`job ${job.id}: queued (${spec.kind}), ${job.queue.ahead} ahead`);
		void this.pump();
		return job;
	}

	/** Cancel a queued or running job. False when there is no such unfinished job. */
	cancel(id: string, why = 'cancelled'): boolean {
		const job = this.jobs.get(id);
		if (!job || job.finished) return false;
		console.log(`job ${id}: ${why}`);
		if (job.status === 'queued') {
			this.waiting = this.waiting.filter((j) => j !== job);
			this.end(job, 'cancelled', { type: 'cancelled' });
			this.places();
			// a sound it came with
			void removeFolder(job.folder);
			return true;
		}
		job.cancelRequested = true;
		this.engine.cancel(id);
		return true;
	}

	/** Forget a finished job and its files before their time. False when there is no such one. */
	forget(id: string): boolean {
		const job = this.jobs.get(id);
		if (!job?.finished) return false;
		this.jobs.delete(id);
		void removeFolder(job.folder);
		return true;
	}

	/** Tell every waiting job its place. */
	private places() {
		const ahead0 = this.running ? 1 : 0;
		this.waiting.forEach((j, i) => j.setQueue(ahead0 + i, this.waiting.length));
	}

	private end(job: Job, status: JobStatus, event: RemoteEvent) {
		job.status = status;
		job.finishedAt = Date.now();
		job.spec = null;
		if (job.ipKey !== null && this.byClient.get(job.ipKey) === job) this.byClient.delete(job.ipKey);
		job.push(event);
	}

	private async pump() {
		if (this.running) return;
		const job = this.waiting.shift();
		if (!job) return;
		this.running = job;
		job.status = 'running';
		job.startedAt = Date.now();
		job.push({ type: 'start' });
		// what the server held to its limits (request.ts), in the run's log
		for (const message of job.spec!.notes ?? [])
			job.push({ type: 'pipeline', event: { type: 'log', message } });
		this.places();
		const timeout = setTimeout(
			() => this.engine.kill(job.id, 'The song took longer than this server allows.'),
			this.cfg.jobTimeoutMs
		);
		try {
			const result = await this.engine.run(job.id, job.spec!, job.folder, (event) =>
				job.push({ type: 'pipeline', event })
			);
			job.result = result;
			this.end(job, 'done', { type: 'done', result });
			console.log(`job ${job.id}: done in ${((Date.now() - job.startedAt) / 1000).toFixed(0)} s`);
		} catch (e) {
			const aborted = e instanceof RunError && e.aborted;
			if (aborted) this.end(job, 'cancelled', { type: 'cancelled' });
			else {
				const message = e instanceof Error ? e.message : String(e);
				console.log(`job ${job.id}: failed: ${message}`);
				this.end(job, 'failed', { type: 'error', message });
			}
		} finally {
			clearTimeout(timeout);
			this.running = null;
			this.places();
			void this.pump();
		}
	}

	/**
	 * Cancel jobs nobody watches any more; forget finished ones after a while: a song (and its files)
	 * after RESULT_TTL_S, a failed or cancelled job (nothing to fetch) after a minute at most.
	 */
	sweep(now = Date.now()) {
		const keepFailed = Math.min(this.cfg.resultTtlMs, FAILED_TTL_MS);
		for (const job of this.jobs.values()) {
			if (!job.finished) {
				if (job.detachedAt !== null && now - job.detachedAt > this.cfg.abandonMs)
					this.cancel(job.id, 'abandoned (nobody listening)');
				continue;
			}
			const ttl = job.status === 'done' ? this.cfg.resultTtlMs : keepFailed;
			if (now - job.finishedAt > ttl) this.forget(job.id);
		}
	}
}
