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
	private ready = false;
	private waiters: (() => void)[] = [];
	private job: Running | null = null;
	private startedAt = 0;
	private backoff = 1000;
	private stopping = false;

	constructor(private path: string) {}

	get up(): boolean {
		return this.ready;
	}

	start() {
		this.ready = false;
		this.startedAt = Date.now();
		const proc = Bun.spawn({
			cmd: [process.execPath, this.path],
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
			for (const w of this.waiters.splice(0)) w();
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
		if (job) {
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

	private send(msg: ToRunner) {
		this.proc?.send(msg);
	}

	private untilReady(): Promise<void> {
		if (this.ready) return Promise.resolve();
		return new Promise((resolve) => this.waiters.push(resolve));
	}

	/** Run a job; resolves with its result, rejects with a RunError. One at a time. */
	async run(
		id: string,
		spec: JobSpec,
		wavPath: string,
		onEvent: (e: PipelineEvent) => void
	): Promise<RemoteResult> {
		if (this.job) throw new Error('The GPU process is busy.');
		const result = new Promise<RemoteResult>((resolve, reject) => {
			this.job = { id, onEvent, resolve, reject };
		});
		await this.untilReady();
		const now = this.job as Running | null; // set in the promise above, maybe cleared since
		if (now?.id !== id) return result; // cancelled while the process was starting
		this.send({ type: 'run', id, ...spec, wavPath });
		return result;
	}

	/** Ask the running job to stop; a job that doesn't within a grace period gets the process killed. */
	cancel(id: string) {
		const job = this.job;
		if (!job || job.id !== id || job.cancelTimer) return;
		if (!this.ready) {
			// not sent yet: nothing on the GPU to stop
			this.settle(job, () => job.reject(new RunError('Cancelled.', true)));
			return;
		}
		job.cancelTimer = setTimeout(() => {
			console.error(`Job ${id} did not stop when cancelled; restarting the GPU process.`);
			this.proc?.kill();
		}, CANCEL_GRACE_MS);
		this.send({ type: 'cancel', id });
	}

	/** Stop a job by restarting the process (a job past its time limit). */
	kill(id: string, message: string) {
		const job = this.job;
		if (!job || job.id !== id) return;
		this.settle(job, () => job.reject(new RunError(message, false)));
		this.proc?.kill();
	}

	stop() {
		this.stopping = true;
		this.proc?.kill();
	}
}
