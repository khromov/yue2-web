// The listening tools for the page. The work is done in one worker (worker.ts), made for the first
// job, one job at a time in the order asked.
//
//   const analysis = createAnalysis({ mock });
//   const fit = await analysis.fit(sound, { tempo, meter, chords }, { signal });
//   const { notes } = await analysis.hear(sound, {}, { onProgress, signal });
//   const line = quantise(notes, { tempo, start: 0 }); // quantise.ts, on the page

import { asset } from '$app/paths';
import { CancelledError } from '../../yue2/cancelled';
import type { Fit } from '../model';
import type { KeyEstimate } from './detect-key';
import type { FitOptions, FitScore } from './fit';
import type { AnalysisJob, ResultOf } from './jobs';
import type { Hearing } from './notes';
import type { PitchRange } from './pitch';
import type { Sound } from './resample';
import type { TempoEstimate } from './tempo';
import type { AnalysisRequest, AnalysisResponse, FinderAt } from './worker';

export type { FitScore, Hearing, KeyEstimate, Sound, TempoEstimate };

export interface JobHandlers {
	/** 0..1. Only stretching and hearing notes take long enough to say. */
	onProgress?: (fraction: number) => void;
	/** Once it fires, the job rejects with CancelledError and its work ends. */
	signal?: AbortSignal;
}

export interface StudioAnalysis {
	/**
	 * Where the beats of a sound made on this score are. Give it the written line if it has one.
	 * From a confidence of 0.7 on use it without a word, from 0.35 on show it, below ask.
	 */
	fit(sound: Sound, score: FitScore, h?: JobHandlers & FitOptions): Promise<Fit>;
	/** A sound with its fit undone (stretch.ts, applyFit): beat 0 at `from` 0, `frames` long. */
	applyFit(
		sound: Sound,
		fit: Fit,
		window?: { from?: number; frames?: number },
		h?: JobHandlers
	): Promise<Float32Array<ArrayBuffer>[]>;
	/**
	 * A whole sound played `rate` times as fast at its pitch (within 3 cents), planar in and out:
	 * frame k is what the sound has at k * rate. The shape store/assets.ts asks for.
	 */
	stretch(
		planar: Float32Array,
		channels: 1 | 2,
		rate: number,
		h?: JobHandlers
	): Promise<Float32Array<ArrayBuffer>>;
	/** The notes of one voice or one instrument; 'low' for a bass. */
	hear(
		sound: Sound,
		options?: { range?: PitchRange; shortest?: number },
		h?: JobHandlers
	): Promise<Hearing>;
	/** The tempo and the first beat of a sound nobody knows the score of. */
	tempo(sound: Sound, h?: JobHandlers): Promise<TempoEstimate>;
	key(sound: Sound, h?: JobHandlers): Promise<KeyEstimate>;
	/** Ends the worker once what was asked for is done; the next job starts another. */
	release(): Promise<void>;
}

/** What is used of a Worker. */
export interface WorkerLike {
	onmessage: ((e: MessageEvent<AnalysisResponse>) => void) | null;
	onerror: ((e: ErrorEvent) => void) | null;
	postMessage(msg: AnalysisRequest): void;
	terminate(): void;
}

export class WorkerAnalysis implements StudioAnalysis {
	private worker: WorkerLike | null = null;
	/** Settles, never rejects, when everything asked for so far is done. */
	private busy: Promise<unknown> = Promise.resolve();

	/** `model`: where the pitch network is. */
	constructor(
		private readonly spawn: () => WorkerLike,
		private readonly model: () => FinderAt
	) {}

	fit(sound: Sound, score: FitScore, { reach, ...h }: JobHandlers & FitOptions = {}) {
		return this.ask({ type: 'fit', sound, score, options: { reach } }, h);
	}

	applyFit(
		sound: Sound,
		fit: Fit,
		{ from = 0, frames }: { from?: number; frames?: number } = {},
		h?: JobHandlers
	) {
		return this.ask({ type: 'apply', sound, fit, from, frames: frames ?? null }, h);
	}

	async stretch(planar: Float32Array, channels: 1 | 2, rate: number, h?: JobHandlers) {
		const frames = planar.length / channels;
		const sound = {
			channels: Array.from({ length: channels }, (_, c) =>
				planar.subarray(c * frames, (c + 1) * frames)
			),
			sampleRate: 48000
		};
		const fit = { offset: 0, rate, confidence: 1 };
		const made = await this.applyFit(sound, fit, { frames: Math.round(frames / rate) }, h);
		const out = new Float32Array(made.length * made[0].length);
		made.forEach((c, i) => out.set(c, i * c.length));
		return out;
	}

	hear(
		sound: Sound,
		{ range = 'normal', shortest }: { range?: PitchRange; shortest?: number } = {},
		h?: JobHandlers
	) {
		return this.ask({ type: 'hear', sound, range, shortest: shortest ?? null }, h);
	}

	tempo(sound: Sound, h?: JobHandlers) {
		return this.ask({ type: 'tempo', sound }, h);
	}

	key(sound: Sound, h?: JobHandlers) {
		return this.ask({ type: 'key', sound }, h);
	}

	release(): Promise<void> {
		const done = this.busy.then(() => this.stop());
		this.busy = done;
		return done;
	}

	private stop() {
		this.worker?.terminate();
		this.worker = null;
	}

	private ask<J extends AnalysisJob>(job: J, h: JobHandlers = {}): Promise<ResultOf<J>> {
		const work = this.busy.then(() => this.run(job, h));
		this.busy = work.catch(() => {});
		if (!h.signal) return work;
		// One still waiting for its turn need not wait to be told
		const { signal } = h;
		return new Promise((resolve, reject) => {
			const cancel = () => reject(new CancelledError());
			if (signal.aborted) cancel();
			else signal.addEventListener('abort', cancel, { once: true });
			work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
		});
	}

	private async run<J extends AnalysisJob>(
		job: J,
		{ onProgress, signal }: JobHandlers
	): Promise<ResultOf<J>> {
		if (signal?.aborted) throw new CancelledError();
		const worker = (this.worker ??= this.spawn());
		let cancel = () => {};
		try {
			return await new Promise<ResultOf<J>>((resolve, reject) => {
				worker.onmessage = ({ data }) => {
					if (data.type === 'progress') onProgress?.(data.fraction);
					else if (data.type === 'error') reject(new Error(data.message));
					else resolve(data.result as ResultOf<J>);
				};
				worker.onerror = (e) => reject(new Error(e.message || 'The listening tools crashed.'));
				cancel = () => reject(new CancelledError());
				signal?.addEventListener('abort', cancel, { once: true });
				worker.postMessage({ job: packed(job), model: this.model() });
			});
		} catch (e) {
			// It computes without looking up, so ending it is the only way to stop it, and the safest
			// thing after a failure
			this.stop();
			throw e;
		} finally {
			signal?.removeEventListener('abort', cancel);
		}
	}
}

/**
 * The job with arrays of its own. A message copies the whole memory under a view, and the two
 * channels of a planar sound are views of one.
 */
function packed<J extends AnalysisJob>(job: J): J {
	const channels = job.sound.channels.map((c) =>
		c.byteLength === c.buffer.byteLength ? c : c.slice()
	);
	return { ...job, sound: { ...job.sound, channels } };
}

/**
 * `mock`: hears notes without the network, for ?mock. All else is the real thing there too. `server`:
 * the address of one that runs the network, asked for before every job; null: it runs here.
 */
export function createAnalysis({
	mock = false,
	server = () => null
}: { mock?: boolean; server?: () => string | null } = {}): StudioAnalysis {
	return new WorkerAnalysis(
		() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
		() => {
			if (mock) return null;
			const at = server();
			return at === null
				? new URL(asset('studio/swift-f0/swift-f0-0.3.0.bin'), document.baseURI).href
				: { server: at };
		}
	);
}
