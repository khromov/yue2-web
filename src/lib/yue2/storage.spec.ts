import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	bytesHere,
	checkRoomFor,
	openSource,
	type DownloadState,
	type OpenOptions
} from './storage';
import { testFiles, type Answer } from './test-files';

const url = 'https://models.test/a.gguf';
const SIZE = 1000;

let rig: ReturnType<typeof testFiles>;
beforeEach(() => {
	vi.useFakeTimers();
	rig = testFiles({ 'a.gguf': SIZE });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Opens it and lets the clock run until that is over; `told`: everything it said on the way. */
async function open(o: OpenOptions = {}, watched = true) {
	const told: (number | DownloadState)[] = [];
	const from = Date.now();
	let over = false;
	const answer = openSource(url, {
		size: SIZE,
		onProgress: (done) => told.push(done),
		...(watched && { onState: (state: DownloadState) => told.push(state) }),
		...o
	})
		.then(
			(source) => ({ source, error: null }),
			(error: Error) => ({ source: null, error })
		)
		.finally(() => (over = true));
	while (!over) await vi.advanceTimersByTimeAsync(100);
	return { ...(await answer), told, took: Date.now() - from };
}
/** The same so many times. */
const times = <T extends Answer | 'lost'>(n: number, x: T): T[] =>
	Array.from({ length: n }, () => x);
const wrong = (n: number, answer: 'unreachable' | { status: number }) =>
	rig.site.answers.set('a.gguf', times(n, answer));

describe('a model file', () => {
	it('is downloaded once and read from the disk from then on', async () => {
		const { source } = await open();
		expect(await source!.read(0, SIZE)).toEqual(rig.site.files.get('a.gguf'));
		await open();
		expect(rig.site.asked).toEqual([['a.gguf', 0]]);
	});

	it('goes on from its last byte after it was stopped', async () => {
		const stop = new AbortController();
		const onProgress = (done: number) => done >= 300 && stop.abort();
		rig.site.before = () => new Promise((done) => setTimeout(done, 600));
		expect((await open({ onProgress, signal: stop.signal })).error?.name).toBe('AbortError');
		const here = await bytesHere(url, SIZE);
		expect(here).toBeGreaterThanOrEqual(300);
		expect(here).toBeLessThan(SIZE);
		expect(rig.disk.open.size).toBe(0);
		const { source, told } = await open();
		expect(told[0]).toBe(here);
		expect(rig.site.asked.at(-1)).toEqual(['a.gguf', here]);
		expect(await source!.read(0, SIZE)).toEqual(rig.site.files.get('a.gguf'));
	});
});

describe('a download that is watched', () => {
	it('tells twice a second how far it is, and takes a slow one for no lost one', async () => {
		rig.site.piece = 4;
		rig.site.before = () => new Promise((done) => setTimeout(done, 100));
		const { told, took } = await open();
		expect(took).toBeGreaterThan(20_000);
		expect(told).not.toContain('lost');
		expect(told.length).toBeGreaterThan(took / 700);
		expect(told.length).toBeLessThan(took / 450);
	});

	it('says when the connection is lost, and when it is back', async () => {
		rig.site.answers.set('a.gguf', [{ breaksAfter: 400 }, 'unreachable']);
		const { source, told } = await open();
		expect(told.filter((x) => typeof x === 'string')).toEqual(['coming', 'lost', 'lost', 'coming']);
		expect(rig.site.asked.map(([, from]) => from)).toEqual([0, 400, 400]);
		expect(await source!.read(0, SIZE)).toEqual(rig.site.files.get('a.gguf'));
	});

	it('takes a connection that brings nothing any more for lost', async () => {
		rig.site.answers.set('a.gguf', [{ stallsAfter: 500 }]);
		const { source, told, took } = await open();
		expect(told).toContain('lost');
		expect(took).toBeGreaterThan(10_000);
		expect(took).toBeLessThan(15_000);
		expect(source!.size).toBe(SIZE);
	});

	it('goes on for as long as every try brings something, and ends when none does', async () => {
		rig.site.answers.set('a.gguf', times(9, { breaksAfter: 100 }));
		expect((await open()).error).toBe(null);
		rig.disk.files.clear();
		wrong(7, 'unreachable');
		const { error, told } = await open();
		expect(error?.message).toBe('Failed to fetch');
		expect(told).toEqual([0, ...times(6, 'lost')]);
	});

	it('ends too when every try brings the same bytes again, as nothing on the way takes a range', async () => {
		rig.site.ranges = false;
		rig.site.answers.set('a.gguf', times(40, { breaksAfter: 400 }));
		const { error } = await open();
		expect(error?.message).toBe('Failed to fetch');
		expect(rig.site.asked.length).toBeLessThan(20);
		rig.disk.files.clear();
		rig.site.answers.set('a.gguf', times(40, { endsAfter: 400 }));
		expect((await open()).error?.message).toMatch(/stopped sending data/);
		// and doesn't when it comes through in the end
		rig.disk.files.clear();
		rig.site.answers.set('a.gguf', times(3, { breaksAfter: 400 }));
		const { source } = await open();
		expect(await source!.read(0, SIZE)).toEqual(rig.site.files.get('a.gguf'));
	});

	it('tells a site that is busy from a connection that is lost', async () => {
		rig.site.answers.set('a.gguf', [{ status: 429 }, { status: 503 }, 'unreachable']);
		const { error, told } = await open();
		expect(error).toBe(null);
		expect(told.filter((x) => typeof x === 'string')).toEqual(['busy', 'busy', 'lost', 'coming']);
	});

	it('ends at once where another try is of no use', async () => {
		wrong(1, { status: 404 });
		const { error, told, took } = await open();
		expect(error?.message).toMatch(/^HTTP 404 /);
		expect(told).toEqual([0]);
		expect(took).toBeLessThan(500);
	});

	it('tells twice a second how far another tab is with it, and fetches nothing itself', async () => {
		rig.site.piece = 10;
		rig.site.before = () => new Promise((done) => setTimeout(done, 100));
		vi.resetModules();
		const other = await import('./storage');
		const theirs = other.openSource(url, { size: SIZE });
		await vi.advanceTimersByTimeAsync(1000);
		expect(rig.disk.open.size).toBe(1);
		const mine = await open();
		expect((await theirs).size).toBe(SIZE);
		expect(rig.site.asked).toEqual([['a.gguf', 0]]);
		const figures = mine.told.filter((x) => typeof x === 'number');
		expect(figures.length).toBeGreaterThan(15);
		expect(figures).toEqual(figures.toSorted((a, b) => a - b));
		expect(mine.told).not.toContain('lost');
	});

	it('says that the other tab’s connection is lost, and when it is back', async () => {
		rig.site.answers.set('a.gguf', [{ breaksAfter: 400 }, ...times(5, 'unreachable' as const)]);
		vi.resetModules();
		const other = await import('./storage');
		const theirs = other.openSource(url, { size: SIZE });
		await vi.advanceTimersByTimeAsync(100);
		rig.site.before = () => new Promise((done) => setTimeout(done, 300));
		const mine = await open();
		expect((await theirs).size).toBe(SIZE);
		expect(mine.error).toBe(null);
		const states = mine.told.filter((x, i, all) => typeof x === 'string' && x !== all[i - 2]);
		expect(states).toEqual(['lost', 'coming']);
		// ten seconds, at two looks a second
		expect(mine.told.indexOf('lost')).toBeGreaterThan(18);
	});
});

describe('the room for a download', () => {
	it('is asked for and given back, and what is no matter of room says nothing', async () => {
		rig.disk.quota = 500;
		await expect(checkRoomFor(501)).rejects.toThrow(/out of storage/);
		await expect(checkRoomFor(500)).resolves.toBeUndefined();
		expect([rig.disk.files.size, rig.disk.open.size]).toEqual([0, 0]);
		vi.stubGlobal('window', {});
		await expect(checkRoomFor(501)).resolves.toBeUndefined();
	});

	it('is looked at when it is this one’s turn to fetch, and not for what is here', async () => {
		const onTurn = vi.fn(async () => {});
		await open({ onTurn });
		await open({ onTurn });
		expect(onTurn).toHaveBeenCalledTimes(1);
		rig.disk.files.clear();
		const { error } = await open({ onTurn: () => Promise.reject(new Error('no room')) });
		expect(error?.message).toBe('no room');
		expect([rig.site.asked.length, rig.disk.files.size]).toEqual([1, 0]);
	});
});

it('is as it was for who doesn’t watch: nothing said between, and seven breaks end it', async () => {
	rig.site.answers.set('a.gguf', times(7, { breaksAfter: 100 }));
	const { error, told } = await open({}, false);
	expect(error?.message).toBe('Failed to fetch');
	expect(told).toEqual([]);
});
