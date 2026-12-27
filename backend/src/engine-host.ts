// What the server asks of an engine, whichever runs: the WebGPU engine's process (runner-host.ts)
// or Blood's (blood-host.ts). Both are child processes that do one job at a time. ProcessHost is
// what they share: a job waits for a process that is ready; a process that dies fails the job it
// was doing and is started again; a job that won't stop costs the process its life.

import type { Subprocess } from 'bun';
import type { RemoteResult } from '../../src/lib/remote/protocol';
import type { EngineFallback, PipelineEvent } from '../../src/lib/yue2/pipeline';
import type { SplitterId } from '../../src/lib/studio/separation/catalog';
import { redact } from './redact';
import type { JobSpec } from './request';

/** A cancelled job that hasn't stopped after this long: the process is restarted. */
const CANCEL_GRACE_MS = 20_000;

export class RunError extends Error {
	constructor(
		message: string,
		readonly aborted: boolean
	) {
		super(message);
	}
}

export interface SoundTools {
	splitters: SplitterId[];
	hears: boolean;
}

export interface EngineHost {
	/** The GPU the engine runs on, and why there is none. */
	readonly gpu: string | null;
	readonly gpuError: string | null;
	/** Another engine works in place of its own, as far as is known. */
	readonly fallback: EngineFallback | null;
	/** What it does with sounds besides making them. */
	readonly tools: SoundTools;
	/** How high a sound is, from a file to a file (protocol.ts, /api/hear). Not a job: at any time. */
	hear(from: string, to: string, signal: AbortSignal): Promise<void>;
	/** The device is a driver running on the CPU (no GPU visible to the process). */
	readonly cpu: boolean;
	/** A process is there to take a job. */
	readonly up: boolean;
	start(): void;
	/**
	 * Do a job; resolves with its result, rejects with a RunError. One at a time. The promise is
	 * returned at once (the caller handles every outcome); the job starts when a process is ready.
	 * Its files go into `folder` (results.ts), which the caller removes.
	 */
	run(
		id: string,
		spec: JobSpec,
		folder: string,
		onEvent: (e: PipelineEvent) => void
	): Promise<RemoteResult>;
	/** Ask a job to stop. One that doesn't within a grace period gets the process killed. */
	cancel(id: string): void;
	/** Stop a job by restarting the process (a job past its time limit). */
	kill(id: string, message: string): void;
	/** Give the GPU's memory back, after the job that has it if there is one: resolves once it is. */
	release(): Promise<void>;
	stop(): void;
}

export interface Running<M> {
	id: string;
	spec: JobSpec;
	folder: string;
	/** The message that starts it in the process, once it is made. */
	msg: M | null;
	/** The process has the job. */
	sent: boolean;
	/** The process is through with it: what is left is this side's. */
	answered: boolean;
	/** Stops what is done for the job on this side. */
	aside: AbortController;
	onEvent: (e: PipelineEvent) => void;
	resolve: (r: RemoteResult) => void;
	reject: (e: RunError) => void;
	cancelTimer?: Timer;
}

export abstract class ProcessHost<M> implements EngineHost {
	gpu: string | null = null;
	gpuError: string | null = null;
	fallback: EngineFallback | null = null;
	tools: SoundTools = { splitters: [], hears: false };
	cpu = false;
	protected proc: Subprocess | null = null;
	protected job: Running<M> | null = null;
	private ready = false;
	private startedAt = 0;
	private backoff = 1000;
	private stopping = false;
	/** The process was stopped to free its memory: the next one starts at once. */
	private resting = false;
	/** Who asked for the memory while a job had it (release). */
	private wanted: (() => void)[] = [];

	/** `label` names the process in the server's log and to a visitor whose job it took along. */
	protected constructor(private label: string) {}

	/** Start the process, which calls becameReady() and at its end exited(). */
	protected abstract launch(): Subprocess;
	/** The message that starts a job, and what must be there before it can. */
	protected abstract prepare(job: Running<M>, signal: AbortSignal): M | Promise<M>;
	protected abstract send(proc: Subprocess, msg: M): void;
	protected abstract askToStop(proc: Subprocess, id: string): void;
	/** Give back the memory of a process that has no job; resolves once it is free. */
	protected abstract free(proc: Subprocess): Promise<void>;
	/** The job under way is over: drop what was kept for it. */
	protected over() {}

	abstract hear(from: string, to: string, signal: AbortSignal): Promise<void>;

	get up(): boolean {
		return this.ready;
	}

	start() {
		this.ready = false;
		this.startedAt = Date.now();
		try {
			this.proc = this.launch();
		} catch (e) {
			this.gpuError = e instanceof Error ? e.message : String(e);
			this.startLater(`did not start (${this.gpuError})`);
		}
	}

	protected becameReady() {
		this.ready = true;
		// a job that waited for this process starts now
		this.dispatch();
	}

	/** The process has ended, though its last words may not be read yet: it gets no job any more. */
	protected gone(p: Subprocess) {
		if (p === this.proc) this.ready = false;
	}

	/**
	 * End a job, once. A stopped job's files may still be read on this side: when that ends, the
	 * next job may be under way, and it must not notice.
	 */
	protected settle(job: Running<M>, f: () => void) {
		if (this.job !== job) return;
		clearTimeout(job.cancelTimer);
		this.job = null;
		this.over();
		f();
		// at once: the next job, which may be waiting already, must come after it
		this.giveBack();
	}

	protected exited(p: Subprocess, code: number | null, signal: number | string | null) {
		if (p !== this.proc) return;
		this.proc = null;
		this.ready = false;
		const why = String(signal ?? `exit code ${code}`);
		const job = this.job;
		// a job that never reached this process waits for the next one
		if (job?.sent && !job.answered) {
			const cancelled = job.cancelTimer !== undefined;
			const message = cancelled
				? 'Cancelled.'
				: `The server’s ${this.label} stopped unexpectedly (${why}).`;
			this.settle(job, () => job.reject(new RunError(message, cancelled)));
		}
		if (this.stopping) return;
		if (this.resting) {
			this.resting = false;
			this.start();
			return;
		}
		this.startLater(`exited (${why})`);
	}

	private startLater(what: string) {
		// a process that dies right after starting is retried less and less often
		this.backoff = Date.now() - this.startedAt < 30_000 ? Math.min(this.backoff * 2, 60_000) : 1000;
		console.error(`The ${this.label} ${what}; restarting in ${this.backoff / 1000} s.`);
		setTimeout(() => {
			if (!this.stopping) this.start();
		}, this.backoff);
	}

	/** Send the waiting job to the process, once both are ready. */
	private dispatch() {
		const job = this.job;
		if (!job || job.sent || !job.msg || !this.ready || !this.proc) return;
		job.sent = true;
		this.send(this.proc, job.msg);
	}

	/** Restart the process: no job goes to it from now on, the next one waits for its successor. */
	protected restart() {
		this.ready = false;
		this.proc?.kill();
	}

	run(
		id: string,
		spec: JobSpec,
		folder: string,
		onEvent: (e: PipelineEvent) => void
	): Promise<RemoteResult> {
		if (this.job) return Promise.reject(new Error(`The ${this.label} is busy.`));
		return new Promise<RemoteResult>((resolve, reject) => {
			const job: Running<M> = {
				id,
				spec,
				folder,
				msg: null,
				sent: false,
				answered: false,
				aside: new AbortController(),
				onEvent,
				resolve,
				reject
			};
			this.job = job;
			void this.make(job);
		});
	}

	private async make(job: Running<M>) {
		try {
			job.msg = await this.prepare(job, job.aside.signal);
		} catch (e) {
			this.fail(job, e);
			return;
		}
		if (this.job === job) this.dispatch();
	}

	/** End a job over what went wrong on this side. */
	protected fail(job: Running<M>, e: unknown) {
		// a job stopped meanwhile is settled already
		if (this.job !== job) return;
		console.error(`job ${job.id} failed:`, e);
		const message = (e instanceof Error ? e.message : String(e)) || 'Unknown error.';
		// a visitor reads this: no internal URL or path (the full error is in the log above)
		this.settle(job, () => job.reject(new RunError(redact(message), false)));
	}

	cancel(id: string) {
		const job = this.job;
		if (!job || job.id !== id || job.cancelTimer) return;
		job.aside.abort();
		if (!job.sent || job.answered) {
			// nothing of it on the GPU to stop
			this.settle(job, () => job.reject(new RunError('Cancelled.', true)));
			return;
		}
		job.cancelTimer = setTimeout(() => {
			console.error(`Job ${id} did not stop when cancelled; restarting the ${this.label}.`);
			this.restart();
		}, CANCEL_GRACE_MS);
		if (this.proc) this.askToStop(this.proc, id);
	}

	kill(id: string, message: string) {
		const job = this.job;
		if (!job || job.id !== id) return;
		job.aside.abort();
		this.settle(job, () => job.reject(new RunError(message, false)));
		if (job.sent && !job.answered) this.restart();
	}

	release(): Promise<void> {
		return new Promise((resolve) => {
			this.wanted.push(resolve);
			this.giveBack();
		});
	}

	/** Do what release() was asked for, unless a job has the memory: its end calls this again. */
	private giveBack() {
		if (this.job || !this.wanted.length) return;
		const asked = this.wanted.splice(0);
		// no process, no memory; one that can't be asked any more is about to be gone
		const free = this.proc ? this.free(this.proc) : Promise.resolve();
		void free
			.catch((e: unknown) => console.warn(`Freeing the ${this.label}'s memory failed:`, e))
			.then(() => asked.forEach((f) => f()));
	}

	/** Free all of the process's memory: a fresh one takes its place at once. */
	protected rest() {
		if (this.job || !this.ready || !this.proc) return;
		this.resting = true;
		this.restart();
	}

	stop() {
		this.stopping = true;
		this.restart();
	}
}
