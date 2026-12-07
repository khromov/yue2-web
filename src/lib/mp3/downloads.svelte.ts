// MP3 downloads of takes. A take is encoded only when its MP3 is asked for, one take at a time
// (later requests wait in a queue), each in a worker of its own that ends with it; the MP3 then
// stays in memory for the session for a repeat download. Nothing is stored.

import type { Take } from '../ui/takes-db';
import type { Mp3WorkerRequest, Mp3WorkerResponse } from './mp3.worker';

export type Mp3Job =
	| { state: 'queued' }
	| { state: 'encoding'; progress: number }
	/** `saved`: the browser was given the file (else the button offers to save it). */
	| { state: 'ready'; mp3: Blob; saved: boolean }
	/** `error` is the encoder's own message, possibly empty. */
	| { state: 'failed'; error: string };

/** One request to encode a take, from its click to its end. */
interface Request {
	message: Mp3WorkerRequest;
	filename: string;
	/** The worker encoding it, once it runs. */
	worker?: Worker;
	reject?: (e: Error) => void;
}

const jobs: Record<string, Mp3Job> = $state({});
/** The request each take waits for or runs (forgetMp3 drops it). Bookkeeping, never rendered. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- see above
const requests = new Map<string, Request>();
/** The end of the queue: each encode starts when the one before it has ended. */
let queue: Promise<void> = Promise.resolve();
/** Encodes queued or running. */
let waiting = 0;

/** How far the take's MP3 has got (reactive); undefined until it is asked for. */
export function mp3Job(id: string): Mp3Job | undefined {
	return jobs[id];
}

/**
 * The button's action: save the take's MP3 if this session has made it, otherwise queue it to be
 * made. The returned promise ends when that encode has (tests wait for it; the UI need not).
 */
export function downloadMp3(take: Take, title: string, filename: string): Promise<void> {
	const job = jobs[take.id];
	if (job?.state === 'queued' || job?.state === 'encoding') return Promise.resolve();
	if (job?.state === 'ready') {
		// still inside the click: the browser lets the download through
		save(job.mp3, filename);
		jobs[take.id] = { state: 'ready', mp3: job.mp3, saved: true };
		return Promise.resolve();
	}
	const req: Request = {
		message: {
			wav: take.wav,
			title,
			comment: `yue2-web · music seed ${take.lmSeed} · sound seed ${take.seed}`
		},
		filename
	};
	requests.set(take.id, req);
	jobs[take.id] = waiting ? { state: 'queued' } : { state: 'encoding', progress: 0 };
	waiting++;
	const done = queue.then(() => run(take.id, req)).finally(() => waiting--);
	queue = done;
	return done;
}

/** Drop a take's MP3, taking it out of the queue or stopping its encoding. */
export function forgetMp3(id: string) {
	const req = requests.get(id);
	requests.delete(id);
	delete jobs[id];
	if (req?.worker) {
		req.worker.terminate();
		req.worker = undefined;
		req.reject?.(new Error('Cancelled.'));
	}
}

async function run(id: string, req: Request): Promise<void> {
	if (requests.get(id) !== req) return; // forgotten while it waited
	jobs[id] = { state: 'encoding', progress: 0 };
	try {
		const mp3 = await encode(id, req);
		if (requests.get(id) !== req) return;
		// The click that asked for it may be long gone (minutes in the queue, or seconds of
		// encoding): a download started without the user's activation can be blocked, or held
		// behind the browser's "multiple downloads" question. Then the button offers "Save MP3".
		const active = navigator.userActivation?.isActive === true;
		if (active) save(mp3, req.filename);
		jobs[id] = { state: 'ready', mp3, saved: active };
	} catch (e) {
		if (requests.get(id) === req)
			jobs[id] = { state: 'failed', error: e instanceof Error ? e.message : String(e) };
	} finally {
		if (requests.get(id) === req) requests.delete(id);
	}
}

function encode(id: string, req: Request): Promise<Blob> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL('./mp3.worker.ts', import.meta.url), { type: 'module' });
		req.worker = worker;
		req.reject = reject;
		/** Events of a worker that was forgotten or has ended are not this request's any more. */
		const current = () => req.worker === worker;
		const end = () => {
			worker.terminate();
			req.worker = undefined;
		};
		worker.onmessage = (e: MessageEvent<Mp3WorkerResponse>) => {
			if (!current()) return;
			const msg = e.data;
			if (msg.type === 'progress') {
				jobs[id] = { state: 'encoding', progress: msg.fraction };
				return;
			}
			end();
			if (msg.type === 'done') resolve(new Blob([msg.mp3], { type: 'audio/mpeg' }));
			else reject(new Error(msg.message));
		};
		// e.g. the worker's script could not be loaded: there is no message worth showing then
		worker.onerror = (e) => {
			e.preventDefault();
			if (!current()) return;
			end();
			reject(new Error(e.message || ''));
		};
		worker.onmessageerror = () => {
			if (!current()) return;
			end();
			reject(new Error(''));
		};
		try {
			worker.postMessage(req.message);
		} catch (e) {
			// e.g. a DataCloneError: the worker never got the job
			end();
			reject(e instanceof Error ? e : new Error(String(e)));
		}
	});
}

function save(mp3: Blob, filename: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(mp3);
	a.download = filename;
	a.click();
	// the download has its own hold on the bytes by then; the delay is for slow browsers
	setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
