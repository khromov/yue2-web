import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { CancelledError } from '../../yue2/cancelled';
import { setModelBaseOverride } from '../../yue2/models';
import { SPLITTERS } from './catalog';
import { routedSplitter, WorkerSplitter, type Splitter, type WorkerLike } from './splitter';
import type { SplitterRequest, SplitterResponse } from './worker';

/** The other end of the messages: answers when the test says so. */
class FakeWorker implements WorkerLike {
	onmessage: WorkerLike['onmessage'] = null;
	onerror: WorkerLike['onerror'] = null;
	asked: SplitterRequest[] = [];
	ended = false;
	postMessage(msg: SplitterRequest) {
		this.asked.push(msg);
	}
	terminate() {
		this.ended = true;
	}
	answer(data: SplitterResponse) {
		this.onmessage?.({ data } as MessageEvent<SplitterResponse>);
	}
}

function setup() {
	const workers: FakeWorker[] = [];
	const splitter = new WorkerSplitter(() => {
		workers.push(new FakeWorker());
		return workers[workers.length - 1];
	});
	return { workers, splitter };
}

const tick = () => new Promise((r) => setTimeout(r));
const audio = new Float32Array(8);
const stems = (level: number): SplitterResponse => ({
	type: 'stems',
	stems: [{ kind: 'other', audio: new Float32Array(8).fill(level) }]
});

/** Collects garbage now, on Bun as on Node. */
function collect() {
	const { Bun } = globalThis as { Bun?: { gc(force: boolean): void } };
	if (Bun) return Bun.gc(true);
	setFlagsFromString('--expose_gc');
	(runInNewContext('gc') as () => void)();
}

describe('WorkerSplitter', () => {
	afterEach(() => setModelBaseOverride(null));

	it('makes no worker before the first split and ends it on release', async () => {
		const { workers, splitter } = setup();
		await splitter.release();
		expect(workers).toHaveLength(0);
		const first = splitter.split({ audio, model: 'htdemucs' });
		await tick();
		workers[0].answer(stems(1));
		expect((await first).stems[0].audio[0]).toBe(1);
		expect(workers[0].ended).toBe(false);

		const released = splitter.release();
		await tick();
		expect(workers[0].asked[1]).toEqual({ type: 'release' });
		expect(workers[0].ended).toBe(false);
		workers[0].answer({ type: 'released' });
		await released;
		expect(workers[0].ended).toBe(true);
	});

	it('runs one split at a time, in order, on one worker', async () => {
		const { workers, splitter } = setup();
		const seen: number[] = [];
		const one = splitter.split({ audio, model: 'htdemucs', onProgress: (p) => seen.push(p.done) });
		const two = splitter.split({ audio, model: 'bs-roformer-sw' });
		await tick();
		expect(workers[0].asked).toHaveLength(1);
		workers[0].answer({ type: 'progress', progress: { stage: 'split', done: 1, total: 2 } });
		workers[0].answer(stems(1));
		expect((await one).stems[0].audio[0]).toBe(1);
		await tick();
		expect(workers[0].asked[1]).toMatchObject({ type: 'split', model: 'bs-roformer-sw' });
		workers[0].answer({ type: 'progress', progress: { stage: 'split', done: 7, total: 9 } });
		workers[0].answer(stems(2));
		expect((await two).stems[0].audio[0]).toBe(2);
		expect(seen).toEqual([1]);
		expect(workers).toHaveLength(1);
	});

	it('ends the worker of a cancelled split at once and goes on with the next', async () => {
		const { workers, splitter } = setup();
		const stop = new AbortController();
		const one = splitter.split({ audio, model: 'htdemucs', signal: stop.signal });
		const two = splitter.split({ audio, model: 'htdemucs' });
		await tick();
		stop.abort();
		await expect(one).rejects.toBeInstanceOf(CancelledError);
		await tick();
		expect(workers[0].ended).toBe(true);
		expect(workers).toHaveLength(2);
		workers[1].answer(stems(3));
		expect((await two).stems[0].audio[0]).toBe(3);
	});

	it('takes a waiting split back without touching the one that runs', async () => {
		const { workers, splitter } = setup();
		const stop = new AbortController();
		const one = splitter.split({ audio, model: 'htdemucs' });
		const two = splitter.split({ audio, model: 'htdemucs', signal: stop.signal });
		await tick();
		stop.abort();
		await expect(two).rejects.toBeInstanceOf(CancelledError);
		expect(workers[0].ended).toBe(false);
		workers[0].answer(stems(1));
		await one;
		await tick();
		expect(workers[0].asked).toHaveLength(1);
	});

	it('starts over with a new worker after a failure', async () => {
		const { workers, splitter } = setup();
		const one = splitter.split({ audio, model: 'htdemucs' });
		await tick();
		workers[0].answer({ type: 'error', message: 'out of memory' });
		await expect(one).rejects.toThrow('out of memory');
		expect(workers[0].ended).toBe(true);
		const two = splitter.split({ audio, model: 'htdemucs' });
		await tick();
		workers[1].onerror?.({ message: '' } as ErrorEvent);
		await expect(two).rejects.toThrow('The splitter crashed.');
	});

	it('keeps neither the mix nor the stems of a split that is done', async () => {
		const { workers, splitter } = setup();
		const sounds: WeakRef<Float32Array>[] = [];
		await (async () => {
			const mix = new Float32Array(1 << 20);
			const work = splitter.split({ audio: mix, model: 'htdemucs' });
			await tick();
			workers[0].asked.length = 0; // a real worker gets a copy
			const made = SPLITTERS.htdemucs.stems.map((kind) => ({ kind, audio: mix.slice() }));
			workers[0].answer({ type: 'stems', stems: made });
			const { stems } = await work;
			for (const audio of [mix, ...stems.map((s) => s.audio)]) sounds.push(new WeakRef(audio));
		})();
		await expect
			.poll(() => {
				collect();
				return sounds.filter((s) => s.deref()).length;
			})
			.toBe(0);
		// the worker is still there, with its model
		expect(workers[0].ended).toBe(false);
	});

	it('goes on with a new worker when the GPU went away between two splits', async () => {
		const { workers, splitter } = setup();
		const one = splitter.split({ audio, model: 'htdemucs' });
		await tick();
		workers[0].answer(stems(1));
		await one;
		const seen: number[] = [];
		const two = splitter.split({ audio, model: 'htdemucs', onProgress: (p) => seen.push(p.done) });
		await tick();
		workers[0].answer({ type: 'lost' });
		await tick();
		expect(workers[0].ended).toBe(true);
		expect(workers[1].asked).toEqual([workers[0].asked[1]]);
		workers[1].answer({ type: 'progress', progress: { stage: 'load', done: 1, total: 1 } });
		workers[1].answer(stems(2));
		expect((await two).stems[0].audio[0]).toBe(2);
		expect(seen).toEqual([1]);
	});

	it('sends no more than the sound when that is part of a larger array', async () => {
		const { workers, splitter } = setup();
		const song = Float32Array.from({ length: 1000 }, (_, i) => i);
		const work = splitter.split({ audio: song.subarray(500, 508), model: 'htdemucs' });
		await tick();
		const [asked] = workers[0].asked;
		const sent = asked.type === 'split' ? asked.audio : null;
		expect(sent).toEqual(song.slice(500, 508));
		expect(sent?.buffer.byteLength).toBe(32);
		workers[0].answer(stems(1));
		await work;
	});

	it('refuses what it can’t split, and keeps its worker', async () => {
		const { workers, splitter } = setup();
		const odd = splitter.split({ audio: new Float32Array(3), model: 'htdemucs' });
		await expect(odd).rejects.toThrow(/stereo/);
		expect(workers).toHaveLength(0);
	});

	it('tells the worker which model mirror the page uses', async () => {
		const { workers, splitter } = setup();
		setModelBaseOverride('http://localhost:8090/');
		const work = splitter.split({ audio, model: 'htdemucs' });
		await tick();
		expect(workers[0].asked[0]).toMatchObject({ modelBase: 'http://localhost:8090' });
		workers[0].answer(stems(1));
		await work;
	});
});

describe('routedSplitter', () => {
	it('splits where it is told to for each split, and makes nothing here that isn’t needed', async () => {
		const seen: string[] = [];
		const splitter = (name: string): Splitter => ({
			split: async () => {
				seen.push(name);
				return { stems: [] };
			},
			release: async () => void seen.push(`${name} released`)
		});
		let made = 0;
		let there: Splitter | null = splitter('there');
		const routed = routedSplitter(
			() => {
				made++;
				return splitter('here');
			},
			() => there
		);
		const job = { audio, model: 'bs-roformer-sw' } as const;
		expect(routed.away).toBe(true);
		await routed.split(job);
		await routed.release();
		expect([seen, made]).toEqual([['there'], 0]);
		there = null;
		expect(routed.away).toBe(false);
		await routed.split(job);
		await routed.split(job);
		await routed.release();
		expect([seen, made]).toEqual([['there', 'here', 'here', 'here released'], 1]);
	});
});
