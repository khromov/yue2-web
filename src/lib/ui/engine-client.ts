// The page's one engine client and whose turn it is on the GPU. The quick song's page
// (app.svelte.ts) and the studio (studio/state) share both: one worker, one model in the GPU's
// memory, and never two at work at once, as the studio's splitter wants that memory too.

import { createSubscriber } from 'svelte/reactivity';
import { isIpad } from '../engines/webgpu-gguf/pacing';
import { CancelledError, EngineClient } from '../yue2/client';
import { getModelBaseOverride } from '../yue2/models';
import type { PipelineEvent, Selection } from '../yue2/pipeline';
import type { GenerateRequest } from '../yue2/request';

// ------------------------------------------------------------------------------------ the client

let client: EngineClient | null = null;
/** ?paced=1 or 0; null: the engine's own choice. */
let paced: boolean | null = null;

/** The client, configured; made at the first call, and anew after a crash. Starts the worker. */
export function engineClient(): EngineClient {
	if (client?.dead) client = null;
	if (!client) {
		client = new EngineClient();
		configure(client);
	}
	return client;
}

/** The client there is, if any: for giving back memory, which is no reason to start a worker. */
export const presentClient = (): EngineClient | null => (client?.dead ? null : client);

/** Another model mirror or pace: for the client there is, and for those to come. */
export function configureEngine(pace: boolean | null = paced) {
	paced = pace;
	const there = presentClient();
	if (there) configure(there);
}

function configure(c: EngineClient) {
	// a worker that crashes meanwhile says so to whoever has a job for it
	c.configure(getModelBaseOverride(), paced, isIpad()).catch(() => {});
}

// ------------------------------------------------------------------------------------ turns

export type GpuUser = 'quick' | 'studio';

interface Turn {
	user: GpuUser;
	start(): void;
}

let holder: GpuUser | null = null;
const line: Turn[] = [];
const watchers = new Set<() => void>();
const watch = createSubscriber((update) => {
	watchers.add(update);
	return () => watchers.delete(update);
});
const tell = () => watchers.forEach((update) => update());

/** Who works on this device's GPU now; null: nobody. Reactive. */
export function gpuHolder(): GpuUser | null {
	watch();
	return holder;
}

/** Whether somebody waits for the other to be done with the GPU. Reactive. */
export function waitsForGpu(user: GpuUser): boolean {
	watch();
	return line.some((t) => t.user === user);
}

/**
 * Wait for the GPU; resolves to the function that gives it back. In the order asked. Rejects with
 * CancelledError when the signal fires first.
 */
export function takeGpu(user: GpuUser, signal?: AbortSignal): Promise<() => void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new CancelledError());
		const leave = () => {
			line.splice(line.indexOf(turn), 1);
			tell();
			reject(new CancelledError());
		};
		const turn: Turn = {
			user,
			start: () => {
				signal?.removeEventListener('abort', leave);
				holder = user;
				resolve(giveBack());
			}
		};
		if (holder === null && !line.length) turn.start();
		else {
			line.push(turn);
			signal?.addEventListener('abort', leave, { once: true });
		}
		tell();
	});
}

function giveBack(): () => void {
	let done = false;
	return () => {
		if (done) return;
		done = true;
		holder = null;
		line.shift()?.start();
		tell();
	};
}

// ------------------------------------------------------------------------------------ the quick page

/** Shown as the first stage's line while the studio has the GPU (i18n/external.ts translates it). */
export const WAITING_FOR_STUDIO = 'Waiting for the studio to finish';

/** What the quick song's page uses of the client, each run in its turn on the GPU. */
class QuickEngine {
	/** The run that waits for its turn or has it. */
	private run: AbortController | null = null;

	plan(selection: Selection, request: GenerateRequest, onEvent?: (e: PipelineEvent) => void) {
		return this.inTurn(onEvent, (c) => c.plan(selection, request, onEvent));
	}

	generate(
		selection: Selection,
		request: GenerateRequest,
		onEvent?: (e: PipelineEvent) => void,
		abcIds?: number[]
	) {
		return this.inTurn(onEvent, (c) => c.generate(selection, request, onEvent, abcIds));
	}

	cancel() {
		this.run?.abort();
		presentClient()?.cancel();
	}

	/** Free the GPU; not while the studio is at work on it. */
	async release() {
		if (holder === null) await presentClient()?.release();
	}

	/** Stop the worker outright; not under the studio's hands. */
	terminate() {
		this.run?.abort();
		if (holder !== 'studio') presentClient()?.terminate();
	}

	private async inTurn<T>(
		onEvent: ((e: PipelineEvent) => void) | undefined,
		work: (c: EngineClient) => Promise<T>
	): Promise<T> {
		const run = new AbortController();
		this.run = run;
		if (holder !== null) onEvent?.({ type: 'stage', stage: 'engine', label: WAITING_FOR_STUDIO });
		try {
			const done = await takeGpu('quick', run.signal);
			try {
				// stopped just as its turn came
				if (run.signal.aborted) throw new CancelledError();
				return await work(engineClient());
			} finally {
				done();
			}
		} finally {
			if (this.run === run) this.run = null;
		}
	}
}

export const quickEngine = new QuickEngine();
