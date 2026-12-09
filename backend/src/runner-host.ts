// The HTTP server's handle on the GPU process (runner.ts): starts it, sends it one job at a time,
// and starts a new one when it dies (driver crash, device loss it could not recover from, a job
// that would not stop). A job running when it dies fails; the queue behind it carries on.

import type { Subprocess } from 'bun';
import type { RemoteResult } from '../../src/lib/remote/protocol';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import type { JobSpec } from './request';
import type { FromRunner, ToRunner } from './runner-protocol';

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

interface Running {
	id: string;
	/** The message that starts it in the GPU process. */
	msg: Extract<ToRunner, { type: 'run' }>;
	/** Sent to the GPU process (false: waiting for one that is ready). */
	sent: boolean;
	onEvent: (e: PipelineEvent) => void;
	resolve: (r: RemoteResult) => void;
	reject: (e: RunError) => void;
	cancelTimer?: Timer;
}

export class RunnerHost {
	/** The GPU the process found, and why it found none. */
	gpu: string | null = null;
	gpuError: string | null = null;
	/** The device is a driver running on the CPU (no GPU visible to the process). */
	cpu = false;
	private proc: Subprocess | null = null;
	/** The process said it is ready, and is not being stopped. */
	private ready = false;
	private job: Running | null = null;
	private startedAt = 0;
	private backoff = 1000;
	private stopping = false;

	/** `env`: the GPU process's environment (tests set their stand-in's through it). */
	constructor(
		private path: string,
		private env: Record<string, string | undefined> = process.env
	) {}

	get up(): boolean {
		return this.ready;
	}

	start() {
		this.ready = false;
		this.startedAt = Date.now();
		const proc = Bun.spawn({
			cmd: [process.execPath, this.path],
			env: this.env,
			stdin: 'ignore',
			stdout: 'inherit',
			stderr: 'inherit',
			serialization: 'json',
			ipc: (msg: FromRunner) => this.onMessage(msg),
			onExit: (p, code, signal) => this.onExit(p, code, signal)
		});
		this.proc = proc;
	}

	private onMessage(msg: FromRunner) {
		if (msg.type === 'ready') {
			this.gpu = msg.gpu;
			this.gpuError = msg.error ?? null;
			this.cpu = msg.cpu;
			if (msg.error)
				console.error(`GPU: none (${msg.error}). Only the mock engine can run (ALLOW_MOCK).`);
			else if (msg.cpu)
				console.warn(
					`GPU: none visible, WebGPU falls back to the CPU (${msg.gpu}). Songs would take hours: ` +
						'give the process a GPU (Docker: --device /dev/dri; Docker on a Mac has none, run natively).'
				);
			else console.log(`GPU: ${msg.gpu}`);
			this.ready = true;
			// a job that waited for this process starts now
			this.dispatch();
			return;
		}
		const job = this.job;
		if (!job || job.id !== msg.id) return;
		if (msg.type === 'event') job.onEvent(msg.event);
		else if (msg.type === 'result') this.settle(job, () => job.resolve(msg.result));
		else this.settle(job, () => job.reject(new RunError(msg.message, msg.aborted)));
	}

	private settle(job: Running, f: () => void) {
		clearTimeout(job.cancelTimer);
		if (this.job === job) this.job = null;
		f();
	}

	private onExit(p: Subprocess, code: number | null, signal: number | string | null) {
		if (p !== this.proc) return;
		this.proc = null;
		this.ready = false;
		const job = this.job;
		// a job that never reached this process waits for the next one
		if (job?.sent) {
			const cancelled = job.cancelTimer !== undefined;
			this.settle(job, () =>
				job.reject(
					new RunError(
						cancelled
							? 'Cancelled.'
							: `The server’s GPU process stopped unexpectedly (${signal ?? `exit code ${code}`}).`,
						cancelled
					)
				)
			);
		}
		if (this.stopping) return;
		// a process that dies right after starting is retried less and less often
		this.backoff = Date.now() - this.startedAt < 30_000 ? Math.min(this.backoff * 2, 60_000) : 1000;
		console.error(
			`GPU process exited (${signal ?? `code ${code}`}); restarting in ${this.backoff / 1000} s.`
		);
		setTimeout(() => this.start(), this.backoff);
	}

	/** Send the waiting job to the process, once it is ready. */
	private dispatch() {
		const job = this.job;
		if (!job || job.sent || !this.ready || !this.proc) return;
		job.sent = true;
		this.proc.send(job.msg);
	}

	/** Restart the process: no job goes to it from now on, the next one waits for its successor. */
	private restart() {
		this.ready = false;
		this.proc?.kill();
	}

	/**
	 * Run a job; resolves with its result, rejects with a RunError. One at a time. The promise is
	 * returned at once (the caller handles every outcome); the job starts when the process is ready.
	 */
	run(
		id: string,
		spec: JobSpec,
		wavPath: string,
		onEvent: (e: PipelineEvent) => void
	): Promise<RemoteResult> {
		if (this.job) return Promise.reject(new Error('The GPU process is busy.'));
		const { kind, selection, request, abcIds } = spec;
		const msg = { type: 'run' as const, id, kind, selection, request, abcIds, wavPath };
		return new Promise<RemoteResult>((resolve, reject) => {
			this.job = { id, msg, sent: false, onEvent, resolve, reject };
			this.dispatch();
		});
	}

	/** Ask the running job to stop; a job that doesn't within a grace period gets the process killed. */
	cancel(id: string) {
		const job = this.job;
		if (!job || job.id !== id || job.cancelTimer) return;
		if (!job.sent) {
			// not sent yet: nothing on the GPU to stop
			this.settle(job, () => job.reject(new RunError('Cancelled.', true)));
			return;
		}
		job.cancelTimer = setTimeout(() => {
			console.error(`Job ${id} did not stop when cancelled; restarting the GPU process.`);
			this.restart();
		}, CANCEL_GRACE_MS);
		this.proc?.send({ type: 'cancel', id });
	}

	/** Stop a job by restarting the process (a job past its time limit). */
	kill(id: string, message: string) {
		const job = this.job;
		if (!job || job.id !== id) return;
		this.settle(job, () => job.reject(new RunError(message, false)));
		if (job.sent) this.restart();
	}

	stop() {
		this.stopping = true;
		this.restart();
	}
}
