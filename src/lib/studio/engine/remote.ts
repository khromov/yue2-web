// The studio's engine on a server (backend/): the WebGPU engine on the server's GPU, or Blood on
// the person's own computer. The jobs, their progress and their results are the browser engine's.
//
// Jobs wait here for the one before them: a public server takes one unfinished job per visitor.

import { RemoteClient, RemoteError, remoteSelection } from '../../remote/client';
import type { RemoteInfo } from '../../remote/protocol';
import type { SplitJob, Stem } from '../separation/types';
import { CancelledError } from '../../yue2/cancelled';
import type { MusicJob, MusicResult, RenderJob, RenderResult } from '../../yue2/edit-types';
import type { EngineFallback, PlanResult, Selection } from '../../yue2/pipeline';
import type { GenerateRequest } from '../../yue2/request';
import type { EngineHandlers, StudioEngine } from './types';

/** What the server said of itself is asked again after this long. */
const INFO_MS = 10_000;
/**
 * How long a job tries again while the server says this visitor still has one: a cancelled job
 * holds the visitor's place until the GPU has let go of it.
 */
const BUSY_MS = 30_000;
const BUSY_RETRY_MS = 1500;

/** Whether a server takes the studio's jobs (one from before the studio only makes songs). */
export function runsStudio(info: RemoteInfo): boolean {
	return !!info.kinds?.includes('music') && info.kinds.includes('render');
}

/** A job waiting for this page's jobs before it. */
interface Ticket {
	start(): void;
	onQueue?(ahead: number | null): void;
}

type Remote = Pick<
	RemoteClient,
	'info' | 'run' | 'music' | 'render' | 'split' | 'cancel' | 'release'
>;

export class ServerEngine implements StudioEngine {
	readonly place = 'server' as const;
	private busy = false;
	private waiting: Ticket[] = [];
	/** The server's job under way, once it has an id. */
	private current: string | null = null;
	private known: { at: number; info: Promise<RemoteInfo> } | null = null;

	/** `onFallback`: a job says that another engine makes it than the server's own. */
	constructor(
		private client: Remote,
		private onFallback?: (f: EngineFallback) => void
	) {}

	/** What the server says of itself, a few seconds old at most. Rejects when it can't be reached. */
	info(): Promise<RemoteInfo> {
		const now = Date.now();
		if (!this.known || now - this.known.at > INFO_MS) {
			const known = { at: now, info: this.client.info() };
			// a failure isn't kept: the next call asks again
			known.info.catch(() => {
				if (this.known === known) this.known = null;
			});
			this.known = known;
		}
		return this.known.info;
	}

	async resolve(selection: Selection): Promise<Selection | null> {
		const info = await this.info();
		return runsStudio(info) ? remoteSelection(selection, info) : null;
	}

	plan(
		selection: Selection,
		request: GenerateRequest,
		h: EngineHandlers = {},
		signal?: AbortSignal
	): Promise<PlanResult> {
		return this.inTurn(h, signal, async (on, created) => {
			const { result } = await this.client.run(
				{ kind: 'plan', selection, request },
				on,
				signal,
				created
			);
			if (result.kind !== 'plan') throw new RemoteError('The server sent no score.', 'lost');
			return result.plan;
		});
	}

	music(job: MusicJob, h: EngineHandlers = {}, signal?: AbortSignal): Promise<MusicResult> {
		return this.inTurn(h, signal, (on, created) => this.client.music(job, on, signal, created));
	}

	render(job: RenderJob, h: EngineHandlers = {}, signal?: AbortSignal): Promise<RenderResult> {
		return this.inTurn(h, signal, (on, created) => this.client.render(job, on, signal, created));
	}

	/** Takes a sound apart, as a splitter in the browser would (separation/splitter.ts). */
	async split({ audio, model, onProgress, signal }: SplitJob): Promise<{ stems: Stem[] }> {
		const h: EngineHandlers = {
			onEvent: (e) => {
				if (e.type === 'split') onProgress?.({ stage: e.stage, done: e.done, total: e.total });
			}
		};
		const stems = await this.inTurn(h, signal, (on, created) =>
			this.client.split(audio, model, on, signal, created)
		);
		return { stems };
	}

	/**
	 * After the jobs asked before it, one that was cancelled and is still stopping on the server
	 * included. Only a server on this machine shares its memory with the page: any other keeps its
	 * model for the next visitor.
	 */
	release(): Promise<void> {
		return this.inTurn({}, undefined, async () => {
			try {
				if ((await this.info()).local) await this.client.release();
			} catch {
				/* no server, no memory to give back */
			}
		});
	}

	/** The page is closing: stop its job on the server, which would notice only a minute later. */
	leave(): void {
		if (this.current) this.client.cancel(this.current);
	}

	/** Run `job` once this page's jobs before it are over. */
	private async inTurn<T>(
		h: EngineHandlers,
		signal: AbortSignal | undefined,
		job: (on: Parameters<Remote['music']>[1], created: (id: string) => void) => Promise<T>
	): Promise<T> {
		await this.turn(h, signal);
		const on = {
			onQueue: (ahead: number) => h.onQueue?.(ahead),
			onStart: () => h.onQueue?.(null),
			onEvent: (e: Parameters<NonNullable<EngineHandlers['onEvent']>>[0]) => {
				if (e.type === 'fallback') this.onFallback?.(e.fallback);
				h.onEvent?.(e);
			}
		};
		const created = (id: string) => (this.current = id);
		try {
			const until = Date.now() + BUSY_MS;
			for (;;) {
				if (signal?.aborted) throw new CancelledError();
				try {
					return await job(on, created);
				} catch (e) {
					if (!(e instanceof RemoteError && e.code === 'ip-busy') || Date.now() > until) throw e;
					h.onQueue?.(1);
					await pause(BUSY_RETRY_MS, signal);
				}
			}
		} finally {
			this.current = null;
			this.busy = false;
			this.waiting.shift()?.start();
			this.places();
		}
	}

	/** Wait for this page's jobs before this one. */
	private turn(h: EngineHandlers, signal?: AbortSignal): Promise<void> {
		if (signal?.aborted) return Promise.reject(new CancelledError());
		if (!this.busy) {
			this.busy = true;
			return Promise.resolve();
		}
		return new Promise((resolve, reject) => {
			const leave = () => {
				this.waiting = this.waiting.filter((t) => t !== ticket);
				this.places();
				reject(new CancelledError());
			};
			const ticket: Ticket = {
				start: () => {
					signal?.removeEventListener('abort', leave);
					this.busy = true;
					resolve();
				},
				onQueue: h.onQueue && ((ahead) => h.onQueue?.(ahead))
			};
			signal?.addEventListener('abort', leave, { once: true });
			this.waiting.push(ticket);
			ticket.onQueue?.(this.waiting.length);
		});
	}

	private places() {
		this.waiting.forEach((t, i) => t.onQueue?.(i + 1));
	}
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const stop = () => {
			clearTimeout(timer);
			reject(new CancelledError());
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener('abort', stop);
			resolve();
		}, ms);
		signal?.addEventListener('abort', stop, { once: true });
	});
}
