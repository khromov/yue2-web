// The HTTP server's handle on the WebGPU engine's process (runner.ts), over Bun's IPC. It starts
// again when it dies (a driver crash, a device loss it could not recover from): engine-host.ts.

import type { Subprocess } from 'bun';
import { packRender } from '../../src/lib/remote/codec';
import type { RemoteJob } from '../../src/lib/remote/protocol';
import { ProcessHost, RunError, type Running } from './engine-host';
import type { JobSpec } from './request';
import type { FromRunner, ToRunner } from './runner-protocol';

type RunMessage = Extract<ToRunner, { type: 'run' }>;

/** A job as it goes over the IPC, which is JSON: latents as the page sends them. */
function wireJob(job: JobSpec): RemoteJob {
	// never asked: this engine says that it has no splitter
	if (job.kind === 'split') throw new Error('The WebGPU engine splits no songs.');
	return job.kind === 'render' ? packRender(job) : job;
}

export class RunnerHost extends ProcessHost<RunMessage> {
	/** The releases the process has yet to answer, in order. */
	private freed: (() => void)[] = [];

	/** `env`: the GPU process's environment (tests set their stand-in's through it). */
	constructor(
		private path: string,
		private env: Record<string, string | undefined> = process.env
	) {
		super('GPU process');
	}

	/** Never asked: it says that it doesn't (tools). */
	override hear(): Promise<void> {
		return Promise.reject(new Error('The WebGPU engine does not listen.'));
	}

	protected launch(): Subprocess {
		this.freed = [];
		return Bun.spawn({
			cmd: [process.execPath, this.path],
			env: this.env,
			stdin: 'ignore',
			stdout: 'inherit',
			stderr: 'inherit',
			serialization: 'json',
			ipc: (msg: FromRunner) => this.onMessage(msg),
			onExit: (p, code, signal) => this.exited(p, code, signal)
		});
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
			this.becameReady();
			return;
		}
		if (msg.type === 'released') {
			this.freed.shift()?.();
			return;
		}
		const job = this.job;
		if (!job || job.id !== msg.id) return;
		if (msg.type === 'event') job.onEvent(msg.event);
		else if (msg.type === 'result') this.settle(job, () => job.resolve(msg.result));
		else this.settle(job, () => job.reject(new RunError(msg.message, msg.aborted)));
	}

	protected prepare(job: Running<RunMessage>): RunMessage {
		return { type: 'run', id: job.id, job: wireJob(job.spec), folder: job.folder };
	}

	protected send(proc: Subprocess, msg: RunMessage) {
		proc.send(msg);
	}

	protected askToStop(proc: Subprocess, id: string) {
		proc.send({ type: 'cancel', id } satisfies ToRunner);
	}

	protected async free(proc: Subprocess) {
		// one that is starting has loaded nothing
		if (!this.up) return;
		const freed = new Promise<void>((resolve) => this.freed.push(resolve));
		proc.send({ type: 'release' } satisfies ToRunner);
		await Promise.race([freed, proc.exited]);
	}
}
