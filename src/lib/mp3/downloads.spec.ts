// The MP3 download flow against a stand-in Worker: no encoder runs here, only the bookkeeping.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Take } from '../ui/takes-db';
import type { Mp3WorkerResponse } from './mp3.worker';

class FakeWorker {
	static all: FakeWorker[] = [];
	/** Make the next postMessage throw, as a DataCloneError would. */
	static failPost = false;
	onmessage: ((e: { data: Mp3WorkerResponse }) => void) | null = null;
	onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null;
	onmessageerror: (() => void) | null = null;
	posted: unknown[] = [];
	terminated = false;
	constructor() {
		FakeWorker.all.push(this);
	}
	postMessage(message: unknown) {
		if (FakeWorker.failPost) {
			FakeWorker.failPost = false;
			throw new DOMException('Blob could not be cloned.', 'DataCloneError');
		}
		this.posted.push(message);
	}
	terminate() {
		this.terminated = true;
	}
	send(data: Mp3WorkerResponse) {
		this.onmessage?.({ data });
	}
	finish() {
		this.send({ type: 'done', mp3: Uint8Array.of(0x49, 0x44, 0x33).buffer });
	}
	crash(message = '') {
		this.onerror?.({ message, preventDefault() {} });
	}
}

let mp3: typeof import('./downloads.svelte');
let saves: string[];
let activation: { isActive: boolean };

/** Let queued promise callbacks and the worker's (synchronous) replies settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));
const take = (id: string) =>
	({ id, wav: new Blob([new Uint8Array(8)]), lmSeed: 1, seed: 2 }) as unknown as Take;
const worker = (i: number) => FakeWorker.all[i];

beforeEach(async () => {
	FakeWorker.all = [];
	FakeWorker.failPost = false;
	saves = [];
	activation = { isActive: true };
	vi.stubGlobal('Worker', FakeWorker);
	vi.stubGlobal('navigator', { userActivation: activation });
	vi.stubGlobal('document', {
		createElement: () => {
			const a = { href: '', download: '', click: () => saves.push(a.download) };
			return a;
		}
	});
	vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mp3');
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
	vi.resetModules();
	mp3 = await import('./downloads.svelte');
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('downloadMp3', () => {
	it('encodes once however often it is clicked, then saves the kept MP3 at once', async () => {
		const a = take('a');
		const done = mp3.downloadMp3(a, 'A', 'a.mp3');
		void mp3.downloadMp3(a, 'A', 'a.mp3'); // a double click
		await settle();
		expect(FakeWorker.all).toHaveLength(1);
		expect(worker(0).posted).toEqual([
			{ wav: a.wav, title: 'A', comment: 'yue2-web · music seed 1 · sound seed 2' }
		]);
		expect(mp3.mp3Job('a')).toEqual({ state: 'encoding', progress: 0 });
		worker(0).send({ type: 'progress', fraction: 0.5 });
		expect(mp3.mp3Job('a')).toEqual({ state: 'encoding', progress: 0.5 });
		worker(0).finish();
		await done;
		// the click is recent enough: the download starts by itself
		expect(saves).toEqual(['a.mp3']);
		expect(mp3.mp3Job('a')).toMatchObject({ state: 'ready', saved: true });
		expect(worker(0).terminated).toBe(true);
		// again: no new encode, and the save happens inside the click
		void mp3.downloadMp3(a, 'A', 'a.mp3');
		expect(saves).toEqual(['a.mp3', 'a.mp3']);
		expect(FakeWorker.all).toHaveLength(1);
	});

	it('waits for a click to save when the one that asked has expired', async () => {
		activation.isActive = false;
		const done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await settle();
		worker(0).finish();
		await done;
		expect(saves).toEqual([]);
		expect(mp3.mp3Job('a')).toMatchObject({ state: 'ready', saved: false });
		void mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		expect(saves).toEqual(['a.mp3']);
		expect(mp3.mp3Job('a')).toMatchObject({ state: 'ready', saved: true });
	});

	it('also waits when the browser cannot say whether the click is recent', async () => {
		vi.stubGlobal('navigator', {});
		const done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await settle();
		worker(0).finish();
		await done;
		expect(saves).toEqual([]);
		expect(mp3.mp3Job('a')).toMatchObject({ state: 'ready', saved: false });
	});

	it('stops the encoding of a take deleted meanwhile, and ignores its worker after', async () => {
		const done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await settle();
		mp3.forgetMp3('a');
		expect(worker(0).terminated).toBe(true);
		expect(mp3.mp3Job('a')).toBeUndefined();
		await done;
		worker(0).send({ type: 'progress', fraction: 0.9 });
		worker(0).finish();
		worker(0).crash('late');
		expect(mp3.mp3Job('a')).toBeUndefined();
		expect(saves).toEqual([]);
	});

	it('shows a worker error and starts afresh on the next click', async () => {
		let done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await settle();
		worker(0).send({ type: 'error', message: 'Not a WAV file.' });
		await done;
		expect(mp3.mp3Job('a')).toEqual({ state: 'failed', error: 'Not a WAV file.' });
		expect(worker(0).terminated).toBe(true);

		done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await settle();
		worker(1).crash(); // e.g. its script did not load: no message
		await done;
		expect(mp3.mp3Job('a')).toEqual({ state: 'failed', error: '' });
		worker(1).crash('again'); // a second error event of the ended worker changes nothing
		expect(mp3.mp3Job('a')).toEqual({ state: 'failed', error: '' });

		done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await settle();
		expect(FakeWorker.all).toHaveLength(3);
		worker(2).finish();
		await done;
		expect(mp3.mp3Job('a')).toMatchObject({ state: 'ready', saved: true });
	});

	it('ends the worker when the job cannot even be posted to it', async () => {
		FakeWorker.failPost = true;
		let done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await done;
		expect(worker(0).terminated).toBe(true);
		expect(mp3.mp3Job('a')).toEqual({ state: 'failed', error: 'Blob could not be cloned.' });
		// nothing of it is left to block the next one
		done = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		await settle();
		worker(1).finish();
		await done;
		expect(mp3.mp3Job('a')).toMatchObject({ state: 'ready' });
	});

	it('encodes one take at a time, the others queued in order', async () => {
		const a = mp3.downloadMp3(take('a'), 'A', 'a.mp3');
		const b = mp3.downloadMp3(take('b'), 'B', 'b.mp3');
		const c = mp3.downloadMp3(take('c'), 'C', 'c.mp3');
		await settle();
		expect(FakeWorker.all).toHaveLength(1);
		expect(mp3.mp3Job('a')?.state).toBe('encoding');
		expect(mp3.mp3Job('b')).toEqual({ state: 'queued' });
		expect(mp3.mp3Job('c')).toEqual({ state: 'queued' });
		void mp3.downloadMp3(take('b'), 'B', 'b.mp3'); // clicking a queued take again changes nothing

		mp3.forgetMp3('b'); // deleted while queued: never encoded
		worker(0).finish();
		await a;
		await b;
		await settle();
		expect(FakeWorker.all).toHaveLength(2);
		expect(worker(1).posted).toMatchObject([{ title: 'C' }]);
		expect(mp3.mp3Job('b')).toBeUndefined();
		expect(mp3.mp3Job('c')?.state).toBe('encoding');
		worker(1).finish();
		await c;
		expect(saves).toEqual(['a.mp3', 'c.mp3']);
		// with the queue empty, the next take starts right away
		void mp3.downloadMp3(take('d'), 'D', 'd.mp3');
		expect(mp3.mp3Job('d')).toEqual({ state: 'encoding', progress: 0 });
	});
});
