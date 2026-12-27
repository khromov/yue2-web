import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TestStorage } from '../store/test-storage';
import type { DownloadProgress, Making } from './downloads';
import { studioTab, until, type StudioTab } from './test-rig';

/** What was asked to be downloaded, and how that goes on. */
interface Asked {
	making: Making;
	awaited: Set<string>;
	tell: (p: Partial<DownloadProgress>) => void;
	done: () => void;
	fail: (e: Error) => void;
	/** Songs that had been begun by then. */
	begun: number;
}

let tab: StudioTab;
let asked: Asked[];
beforeEach(async () => {
	tab = await studioTab(new TestStorage(), { short: true });
	asked = [];
	vi.spyOn(tab.studio.setup, 'bring').mockImplementation(
		(making, awaited, onProgress) =>
			new Promise((done, fail) => {
				const tell = (p: Partial<DownloadProgress>) =>
					onProgress({ done: 0, total: 5e9, state: 'coming', left: null, ...p });
				asked.push({ making, awaited, tell, done, fail, begun: tab.hold.asked });
			})
	);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const idle = () => until('the queue is done', () => !tab.studio.queue.busy);
const next = async (n = 1) => {
	await until('something is to be downloaded', () => asked.length === n);
	return asked[n - 1];
};

it('downloads all that a song needs before its making starts, and shows it as the first step', async () => {
	const { queue, setup } = tab.studio;
	const job = queue.makeSong({ takes: 2 })!;
	const { making, tell, done, begun } = await next();
	expect(making.selections).toEqual([setup.selection, setup.selection]);
	expect(making.splitter).toBe('bs-roformer-sw');
	expect(begun).toBe(0);
	tell({ done: 1e9, left: 300 });
	expect(job.step).toMatchObject({ id: 'fetch', doing: 'download', done: 1e9, left: 300 });
	expect(job.progress.steps.map((s) => s.id)).toEqual([
		'fetch',
		'write',
		'paint',
		'align',
		'split'
	]);
	expect(job.progress.overall).toBe(0);
	tell({ done: 1e9, state: 'lost' });
	expect(job.step).toMatchObject({ id: 'fetch', doing: 'reconnect', done: 1e9 });
	expect(tab.hold.asked).toBe(0);
	done();
	await idle();
	expect([job.status, job.songIds.length, asked.length]).toEqual(['done', 2, 1]);
});

it('begins nothing when the download fails, and tries again with the same files in mind', async () => {
	const { queue } = tab.studio;
	const job = queue.makeSong({ takes: 1 })!;
	const first = await next();
	first.tell({ done: 1e9 });
	first.fail(new TypeError('Failed to fetch'));
	await idle();
	expect([job.status, job.error?.code, job.step?.id]).toEqual(['failed', 'download', 'fetch']);
	expect(tab.hold.asked).toBe(0);
	queue.retry(job.id);
	const second = await next(2);
	expect(second.awaited).toBe(first.awaited);
	second.done();
	await idle();
	expect(job.status).toBe('done');
});

it('has no such step when nothing is missing', async () => {
	const job = tab.studio.queue.makeSong({ takes: 1 })!;
	(await next()).done();
	await idle();
	expect(job.progress.steps.map((s) => s.id)).toEqual(['write', 'paint', 'align', 'split']);
});

it('asks for no more than a job uses: the splitter to split, nothing to listen', async () => {
	const { queue, setup } = tab.studio;
	const song = queue.makeSong({ takes: 1 })!;
	(await next()).done();
	await idle();
	queue.splitAgain(song.songIds[0], 'htdemucs');
	const split = await next(2);
	expect(split.making).toEqual({ selections: [], splitter: 'htdemucs' });
	split.done();
	await idle();
	queue.makeStem(null, { first: 0, last: 0 }, { stem: 'bass', takes: 1 });
	const stem = await next(3);
	expect(stem.making).toEqual({ selections: [setup.selection], splitter: 'bs-roformer-sw' });
	stem.done();
	await idle();
	const take = tab.studio.project.tracks.flatMap((t) => t.clips.flatMap((c) => c.takes))[0];
	queue.findNotes(take.id);
	await idle();
	expect(asked.length).toBe(3);
});

it('downloads nothing for a strong tag the server can’t do, and goes by the tags as they are on another try', async () => {
	const { queue, setup, edits } = tab.studio;
	edits.setStyle('pop, saxophone');
	edits.setTagStrength('saxophone', 2);
	const strong = vi.spyOn(setup, 'strongTags', 'get').mockReturnValue(false);
	const job = queue.makeSong({ takes: 1 })!;
	await idle();
	expect([job.status, job.error?.code]).toEqual(['failed', 'server-no-strong-tags']);
	expect(job.error?.ways).toEqual(['retry', 'settings']);
	expect([asked.length, tab.hold.asked]).toEqual([0, 0]);
	edits.setTagStrength('saxophone', 0);
	queue.retry(job.id);
	(await next()).done();
	await idle();
	expect(job.status).toBe('done');
	edits.setTagStrength('saxophone', 1);
	strong.mockReturnValue(true);
	queue.makeSong({ takes: 1 });
	(await next(2)).done();
	await idle();
	expect(asked.length).toBe(2);
});

it('needs only what is still to be made of a job that is tried again', async () => {
	const { queue } = tab.studio;
	const { engine } = tab.tools;
	const music = engine.music.bind(engine);
	const spy = vi.spyOn(engine, 'music');
	spy.mockImplementationOnce(music).mockRejectedValueOnce(new Error('Oops'));
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const job = queue.makeSong({ takes: 3 })!;
	(await next()).done();
	await idle();
	expect([job.status, job.songIds.length]).toEqual(['failed', 1]);
	queue.retry(job.id);
	const { making, done } = await next(2);
	expect(making.selections.length).toBe(2);
	done();
	await idle();
	expect(job.songIds.length).toBe(3);
});

it('splits with what the server says it has when the turn comes, not with what was known before', async () => {
	const { queue, setup } = tab.studio;
	const song = queue.makeSong({ takes: 1 })!;
	(await next()).done();
	await idle();
	let answered = false;
	vi.spyOn(setup, 'place', 'get').mockReturnValue('server');
	vi.spyOn(setup, 'askServer').mockImplementation(async () => void (answered = true));
	vi.spyOn(setup, 'splitter', 'get').mockImplementation(() =>
		answered ? 'bs-roformer-sw' : 'htdemucs'
	);
	queue.splitAgain(song.songIds[0]);
	const split = await next(2);
	expect(split.making).toEqual({ selections: [], splitter: 'bs-roformer-sw' });
	split.done();
	await idle();
});

it('says that the server is away before it is asked to split', async () => {
	const { queue, setup } = tab.studio;
	const song = queue.makeSong({ takes: 1 })!;
	(await next()).done();
	await idle();
	const order = { kind: 'split', songId: song.songIds[0] } as const;
	expect(queue.whyNot(order)).toBeNull();
	vi.spyOn(setup, 'splitsThere', 'get').mockReturnValue(true);
	setup.serverUp = false;
	expect(queue.whyNot(order)).toBe('server-down');
});
