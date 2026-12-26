// A mix into its stems, in this browser. The page's side of it: the work is done in a worker
// (worker.ts), made for the first split and ended by release().
//
//   const splitter = createSplitter({ mock });
//   const { stems } = await splitter.split({ audio, model: 'htdemucs', onProgress, signal });
//   await splitter.release();

import { CancelledError } from '../../yue2/cancelled';
import { getModelBaseOverride } from '../../yue2/models';
import { SPLITTERS, type SplitterId } from './catalog';
import type { SplitProgress } from './net';
import type { Stem } from './separate';
import type { SplitterRequest, SplitterResponse } from './worker';

export type { SplitProgress, Stem };

export interface SplitJob {
	/**
	 * Planar stereo at 48 kHz: all of the left channel, then all of the right. It is read when its
	 * turn comes and left as it was. A short stretch of a song splits as it would within the song
	 * only if the networks hear what is around it: give 2 to 4 s more on both sides and cut them off
	 * the stems.
	 */
	audio: Float32Array;
	model: SplitterId;
	onProgress?: (p: SplitProgress) => void;
	signal?: AbortSignal;
}

export interface Splitter {
	/**
	 * The model's stems, in the order the catalog lists them. Each is as long as the mix and starts
	 * where it does, and together they add up to it. Splits run one at a time, in the order asked.
	 * Rejects with CancelledError as soon as the signal fires, and then holds nothing on the GPU.
	 */
	split(job: SplitJob): Promise<{ stems: Stem[] }>;
	/**
	 * Ends the worker, once the splits asked for so far are done, and gives the GPU's memory back:
	 * the model stays loaded between splits until then. The next split loads it again.
	 */
	release(): Promise<void>;
}

/** What it uses of a Worker. */
export interface WorkerLike {
	onmessage: ((e: MessageEvent<SplitterResponse>) => void) | null;
	onerror: ((e: ErrorEvent) => void) | null;
	postMessage(msg: SplitterRequest): void;
	terminate(): void;
}

function check({ audio, model }: SplitJob) {
	if (!Object.hasOwn(SPLITTERS, model)) throw new Error(`Unknown splitter “${model}”.`);
	if (audio.length % 2)
		throw new Error('A splitter takes stereo sound, one channel after the other.');
}

/** Settles as `work` does, or with a CancelledError as soon as the signal fires. */
function orCancelled<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
	if (!signal) return work;
	return new Promise<T>((resolve, reject) => {
		const cancel = () => reject(new CancelledError());
		if (signal.aborted) cancel();
		else signal.addEventListener('abort', cancel, { once: true });
		work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
	});
}

/** What every splitter keeps to: one thing at a time, in the order asked, and no answer too late. */
abstract class QueuedSplitter implements Splitter {
	/** Settles, never rejects, when what was asked for so far is done. */
	private busy: Promise<void> = Promise.resolve();

	split(job: SplitJob): Promise<{ stems: Stem[] }> {
		return orCancelled(
			this.enqueue(async () => {
				if (job.signal?.aborted) throw new CancelledError();
				check(job);
				return { stems: await this.run(job) };
			}),
			job.signal
		);
	}

	release(): Promise<void> {
		return this.enqueue(() => this.end());
	}

	protected abstract run(job: SplitJob): Promise<Stem[]>;
	protected abstract end(): Promise<void>;

	private enqueue<T>(run: () => Promise<T>): Promise<T> {
		const work = this.busy.then(run);
		// settles with nothing: the stems are the caller's alone, to drop when it is done with them
		const done = () => {};
		this.busy = work.then(done, done);
		return work;
	}
}

export class WorkerSplitter extends QueuedSplitter {
	private worker: WorkerLike | null = null;

	constructor(private readonly spawn: () => WorkerLike) {
		super();
	}

	protected async run(job: SplitJob): Promise<Stem[]> {
		const { model } = job;
		// a message carries the whole buffer behind an array, both ways
		const whole = job.audio.byteLength === job.audio.buffer.byteLength;
		const audio = whole ? job.audio : job.audio.slice();
		const request = { type: 'split', model, audio, modelBase: getModelBaseOverride() } as const;
		let answer = await this.ask(request, job);
		if (answer.type === 'lost') {
			// the GPU went away between two splits: only a new worker gets it back
			this.stop();
			answer = await this.ask(request, job);
		}
		if (answer.type !== 'stems') throw new Error('The splitter gave no stems.');
		return answer.stems;
	}

	protected async end(): Promise<void> {
		if (!this.worker) return;
		await this.ask({ type: 'release' }).catch(() => {});
		this.stop();
	}

	private stop() {
		this.worker?.terminate();
		this.worker = null;
	}

	/** One request and its answer. After a failure or a cancelled job the worker is a new one. */
	private async ask(
		request: SplitterRequest,
		{ onProgress, signal }: Pick<SplitJob, 'onProgress' | 'signal'> = {}
	): Promise<SplitterResponse> {
		const worker = (this.worker ??= this.spawn());
		let cancel = () => {};
		try {
			return await new Promise<SplitterResponse>((resolve, reject) => {
				worker.onmessage = ({ data }) => {
					if (data.type === 'progress') onProgress?.(data.progress);
					else if (data.type === 'error') reject(new Error(data.message));
					else resolve(data);
				};
				worker.onerror = (e) => reject(new Error(e.message || 'The splitter crashed.'));
				cancel = () => reject(new CancelledError());
				signal?.addEventListener('abort', cancel, { once: true });
				worker.postMessage(request);
			});
		} catch (e) {
			// also the quickest way to stop one: nothing on the GPU outlives its worker
			this.stop();
			throw e;
		} finally {
			signal?.removeEventListener('abort', cancel);
			// the worker may stay for long, and these would keep the job's sound with it
			worker.onmessage = null;
			worker.onerror = null;
		}
	}
}

class MockSplitter extends QueuedSplitter {
	protected async run({ audio, model, onProgress, signal }: SplitJob): Promise<Stem[]> {
		const { splitByFilters } = await import('./mock');
		return splitByFilters(
			audio,
			SPLITTERS[model].stems,
			(done, total) => onProgress?.({ stage: 'split', done, total }),
			signal
		);
	}

	protected async end(): Promise<void> {}
}

/** `mock`: the stand-in of ?mock, which needs no GPU and no download. */
export function createSplitter({ mock = false }: { mock?: boolean } = {}): Splitter {
	if (mock) return new MockSplitter();
	return new WorkerSplitter(
		() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
	);
}
