import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runFiles } from '../../ui/first-run';
import { CancelledError } from '../../yue2/cancelled';
import { hubUrl, setModelBaseOverride } from '../../yue2/models';
import type { Selection } from '../../yue2/pipeline';
import { testFiles } from '../../yue2/test-files';
import { SPLITTERS, splitterFile } from '../separation/catalog';
import { download, filesFor, missingFiles, Pace, type DownloadProgress } from './downloads';
import type { DownloadRequest, DownloadResponse, WantedFile } from './downloads-worker';
import { asStudioError } from './errors';

const selection: Selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v2'
};
const splitter = 'bs-roformer-sw';
const music = runFiles(selection).reduce((sum, f) => sum + f.size, 0);
const split = splitterFile(SPLITTERS[splitter], true).size;

describe('what is still to be downloaded', () => {
	it('is every file on a first visit, and nothing once all are here', async () => {
		const none = await missingFiles('browser', selection, splitter, true, async () => 0);
		expect(none).toEqual({ music, splitter: split, total: music + split });
		const all = await missingFiles('browser', selection, splitter, true, async (_, size) => size);
		expect(all).toEqual({ music: 0, splitter: 0, total: 0 });
	});

	it('leaves out what a stopped download has brought already', async () => {
		const model = runFiles(selection).reduce((a, b) => (b.size > a.size ? b : a));
		const here = async (url: string) => (url === hubUrl(model) ? 1e9 : 0);
		const found = await missingFiles('browser', selection, splitter, true, here);
		expect(found?.music).toBe(music - 1e9);
	});

	it('is only the splitter where a server makes the music', async () => {
		const found = await missingFiles('server', selection, splitter, true, async () => 0);
		expect(found).toEqual({ music: 0, splitter: split, total: split });
	});

	it('is not known where the browser can’t look', async () => {
		const blocked = () => Promise.reject(new Error('blocked'));
		expect(await missingFiles('browser', selection, null, true, blocked)).toBeNull();
	});
});

describe('the files of a job', () => {
	const making = { selections: [selection, selection], splitter } as const;

	it('are those of all its songs and of the splitting, once each', () => {
		const files = filesFor('browser', making);
		expect(files).toEqual([...runFiles(selection), SPLITTERS[splitter].file]);
		expect(filesFor('browser', making, false).at(-1)).toBe(SPLITTERS[splitter].fileF32);
		expect(filesFor('browser', { ...making, splitter: null })).toEqual(runFiles(selection));
	});

	it('are only what this browser runs itself, where a server makes the songs', () => {
		expect(filesFor('server', making)).toEqual([SPLITTERS[splitter].file]);
		expect(filesFor('server', { ...making, splitter: null })).toEqual([]);
	});
});

describe('the download before a job', () => {
	const file = (path: string, size: number): WantedFile => ({
		repo: 'a/b',
		revision: 'c',
		path,
		size
	});
	const [words, sound, model] = [file('words', 100), file('sound', 600), file('model', 2000)];
	const files = [words, model, sound];

	let rig: ReturnType<typeof testFiles>;
	beforeEach(() => {
		vi.useFakeTimers();
		rig = testFiles({ words: 100, sound: 600, model: 2000 });
	});
	afterEach(() => {
		setModelBaseOverride(null);
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	/** A worker of its own, with the real code in it. */
	function spawn() {
		const scope = {
			onmessage: null as ((e: { data: DownloadRequest }) => void) | null,
			postMessage: (data: DownloadResponse) =>
				worker.onmessage?.({ data } as MessageEvent<DownloadResponse>),
			close: () => void ended++
		};
		vi.resetModules();
		vi.stubGlobal('self', scope);
		const ready = import('./downloads-worker');
		const worker = {
			onmessage: null as ((e: MessageEvent<DownloadResponse>) => void) | null,
			onerror: null,
			postMessage: (data: DownloadRequest) => void ready.then(() => scope.onmessage!({ data }))
		};
		spawned++;
		return worker;
	}
	let spawned: number;
	let ended: number;
	beforeEach(() => (spawned = ended = 0));

	function begin(wanted = files, awaited = new Set<string>()) {
		const told: DownloadProgress[] = [];
		const stop = new AbortController();
		const handlers = {
			onProgress: (p: DownloadProgress) => void told.push(p),
			signal: stop.signal,
			spawn
		};
		const state = { over: false, error: null as Error | null };
		void download(wanted, awaited, handlers)
			.catch((e: Error) => void (state.error = e))
			.finally(() => (state.over = true));
		return { told, stop, state, awaited };
	}
	async function finish(job: ReturnType<typeof begin>) {
		while (!job.state.over) await vi.advanceTimersByTimeAsync(100);
		return job;
	}
	const slow = () => (rig.site.before = () => new Promise((done) => setTimeout(done, 1000)));

	it('is one for all files, counted together, the smallest first', async () => {
		const { told, state } = await finish(begin());
		expect(state.error).toBe(null);
		expect(rig.site.asked).toEqual([
			['words', 0],
			['sound', 0],
			['model', 0]
		]);
		expect(told[0]).toEqual({ done: 0, total: 2700, state: 'coming', left: null });
		expect(told.at(-1)).toMatchObject({ done: 2700, total: 2700 });
		const figures = told.map((p) => p.done);
		expect(figures).toEqual(figures.toSorted((a, b) => a - b));
		expect([spawned, ended]).toEqual([1, 1]);
	});

	it('doesn’t begin when all of it is here, on a mirror, or where nothing is kept', async () => {
		await finish(begin());
		expect((await finish(begin())).told).toEqual([]);
		setModelBaseOverride('http://localhost:8090');
		rig.disk.files.clear();
		expect((await finish(begin())).told).toEqual([]);
		setModelBaseOverride(null);
		vi.stubGlobal('navigator', {});
		const { told, state } = await finish(begin());
		expect([told, state.error, spawned]).toEqual([[], null, 1]);
	});

	it('stops at once, and a second try goes on from its figures', async () => {
		slow();
		const first = begin();
		await vi.advanceTimersByTimeAsync(12_000);
		const { done } = first.told.at(-1)!;
		expect(done).toBeGreaterThan(700);
		first.stop.abort();
		await vi.advanceTimersByTimeAsync(0);
		expect(first.state.error).toBeInstanceOf(CancelledError);
		const second = await finish(begin(files, first.awaited));
		expect(second.state.error).toBe(null);
		expect(second.told[0].total).toBe(2700);
		expect(second.told[0].done).toBeGreaterThanOrEqual(done);
		// two are here, and the third goes on from where it was
		expect(rig.site.asked.map(([name]) => name)).toEqual(['words', 'sound', 'model', 'model']);
		expect(rig.site.asked.at(-1)![1]).toBeGreaterThan(0);
		expect([spawned, ended, rig.disk.open.size]).toEqual([2, 2, 0]);
		// one that is asked for anew counts what is still missing for it
		rig.disk.files.delete([...rig.disk.files.keys()].find((k) => k.endsWith('words'))!);
		expect((await finish(begin())).told[0]).toMatchObject({ done: 0, total: 100 });
	});

	it('fetches a file once for two that want it at the same time', async () => {
		slow();
		const [a, b] = [begin(), begin([words, sound])];
		await Promise.all([finish(a), finish(b)]);
		expect([a.state.error, b.state.error]).toEqual([null, null]);
		expect(rig.site.asked.map(([name]) => name).toSorted()).toEqual(['model', 'sound', 'words']);
		expect(b.told.at(-1)).toMatchObject({ done: 700, total: 700 });
	});

	it('says while the connection is lost, and what ended it', async () => {
		rig.site.answers.set('sound', [{ breaksAfter: 300 }, 'unreachable', 'unreachable']);
		const { told, state } = await finish(begin());
		expect(state.error).toBe(null);
		const lost = told.filter((p) => p.state !== 'coming');
		expect(lost).toEqual([{ done: 400, total: 2700, state: 'lost', left: null }]);
		expect(told.at(-1)!.state).toBe('coming');
		rig.disk.files.clear();
		rig.site.answers.set('words', [{ status: 404 }]);
		const refused = await finish(begin());
		expect(asStudioError(refused.state.error)?.code).toBe('download-refused');
		expect(rig.disk.sizeOf('model')).toBe(null);
	});

	it('checks a file that has a sum as soon as it is here, and keeps no damaged one', async () => {
		const sum = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
		const good = { ...sound, sha256: sum(rig.site.files.get('sound')!) };
		expect((await finish(begin([good]))).state.error).toBe(null);
		rig.disk.files.clear();
		const bad = { ...sound, sha256: sum(new Uint8Array(3)) };
		const { state } = await finish(begin([bad, model]));
		expect(asStudioError(state.error)?.code).toBe('download-damaged');
		expect([rig.disk.sizeOf('sound'), rig.disk.sizeOf('model')]).toEqual([null, null]);
	});

	it('doesn’t begin what there is no room for', async () => {
		rig.disk.quota = 2699;
		const { state } = await finish(begin());
		expect(asStudioError(state.error)?.code).toBe('storage-full');
		expect(rig.site.asked).toEqual([]);
		rig.disk.quota = 2700;
		expect((await finish(begin())).state.error).toBe(null);
	});

	it('finds out that there is no room where the browser says there is', async () => {
		[rig.disk.says, rig.disk.quota] = [1e10, 2699];
		const { state } = await finish(begin());
		expect(asStudioError(state.error)?.code).toBe('storage-full');
		expect([rig.site.asked, rig.disk.files.size]).toEqual([[], 0]);
		// what is here already, of a file that isn't whole too, needs no more
		rig.disk.quota = 2700;
		rig.site.answers.set('model', [{ breaksAfter: 1000 }, { status: 404 }]);
		await finish(begin());
		expect(rig.disk.sizeOf('model')).toBe(1000);
		expect((await finish(begin())).state.error).toBe(null);
	});

	it('asks for no room for what another tab is fetching, which could be in the way of that', async () => {
		slow();
		rig.disk.quota = 2700;
		const a = begin();
		await vi.advanceTimersByTimeAsync(3000);
		const b = await finish(begin());
		expect([(await finish(a)).state.error, b.state.error]).toEqual([null, null]);
		expect(rig.disk.made.filter((name) => name === 'room-check')).toHaveLength(1);
	});

	it('says that the site is busy, and not that there is no connection', async () => {
		rig.site.answers.set('sound', [{ status: 429 }]);
		const { told, state } = await finish(begin());
		expect(state.error).toBe(null);
		expect(told.filter((p) => p.state !== 'coming').map((p) => p.state)).toEqual(['busy']);
	});
});

describe('how long it still takes', () => {
	it('is told once there is enough to go by, and holds still for some seconds', () => {
		let now = 0;
		const pace = new Pace(() => now);
		const at = (seconds: number, done: number) => {
			now = 1000 * seconds;
			return pace.left(done, 1000);
		};
		expect([at(0, 200), at(4, 240)]).toEqual([null, null]);
		expect(at(5, 250)).toBe(75);
		expect(at(7, 400)).toBe(75);
		expect(at(10, 300)).toBe(70);
		// only the last half minute counts
		for (let t = 11; t <= 60; t++) at(t, 300 + 4 * (t - 10));
		expect(at(65, 520)).toBeCloseTo(120, 0);
		pace.restart();
		expect([at(66, 520), at(70, 520), at(72, 520)]).toEqual([null, null, null]);
	});
});
