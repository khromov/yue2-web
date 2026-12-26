// From one project to another: nothing of the first is lost on the way, and nothing of it is left
// in the second.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubWorklets, TestContext } from '../audio/test-context';
import type { Project } from '../model';
import { TestStorage } from '../store/test-storage';
import { GUIDE } from './headphones.svelte';
import { holdSound, studioTab, until, type StudioTab, type TabOptions } from './test-rig';

let browser: TestStorage;
let ctx: TestContext;
let live: boolean;

beforeEach(async () => {
	vi.useFakeTimers();
	await stubWorklets();
	browser = new TestStorage();
	ctx = new TestContext();
	live = false;
	const getUserMedia = () => {
		live = true;
		const track = {
			label: 'Microphone',
			getSettings: () => ({ deviceId: 'built-in', latency: 0.01 }),
			addEventListener: () => {},
			stop: () => (live = false)
		};
		return Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] });
	};
	const enumerateDevices = () => Promise.resolve([]);
	Object.assign(browser.navigator, { mediaDevices: { getUserMedia, enumerateDevices } });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** Lets time pass until it is done. */
async function during<T>(work: Promise<T>): Promise<T> {
	let over = false;
	const end = () => (over = true);
	work.then(end, end);
	while (!over) await ctx.run(0.05);
	return work;
}
const tabOf = (o: TabOptions = {}) => during(studioTab(browser, { audio: ctx, ...o }));
const again = async (project: string) => (await tabOf({ address: { project } })).studio;
const clipsOf = (p: Project) => p.tracks.flatMap((t) => t.clips);

/** Two songs, the first of them open. */
async function twoSongs(): Promise<StudioTab & { first: string; second: string }> {
	const tab = await tabOf();
	const { library } = tab.studio;
	const first = tab.studio.project.id;
	await during(library.create());
	const second = tab.studio.project.id;
	await during(library.open(first));
	return { ...tab, first, second };
}

/** Sings to it for some seconds, and goes on. */
async function sing({ studio }: StudioTab, seconds = 1.5) {
	studio.setup.set({ countIn: 0 });
	expect(await during(studio.intake.open())).toBe(true);
	expect(await during(studio.intake.record({ from: 0 }))).toBe(true);
	await ctx.run(seconds);
	expect(studio.intake.recording).toBe('recording');
}

describe('a project that can’t be opened', () => {
	it('leaves the one that is open as it was, to be edited, undone and saved', async () => {
		const { studio, first, second } = await twoSongs();
		studio.edits.setName('Before');
		browser.rows('projects').delete(second);
		browser.rows('summaries').delete(second);
		expect(await during(studio.library.open(second))).toBe(false);
		expect([studio.library.problem?.code, studio.project.id]).toEqual(['project-gone', first]);
		expect([studio.canEdit, studio.undoLabel]).toEqual([true, 'name']);
		expect(studio.edits.setName('After')).toBe(true);
		await during(studio.save());
		expect((await again(first)).project.name).toBe('After');
	});

	it('nor does one that can’t be read, made or brought in', async () => {
		const { studio, first, second } = await twoSongs();
		Object.assign(browser.rows('projects').get(second)!, { sections: 'nonsense', version: 'x' });
		browser.rows('projects').set(second, { id: second });
		await during(studio.library.open(second));
		browser.database.failCommit = 'UnknownError';
		await during(studio.library.create());
		browser.database.failCommit = null;
		await during(studio.library.importFile(new Blob(['no ZIP'])));
		expect(studio.project.id).toBe(first);
		studio.edits.setName('After');
		await during(studio.save());
		expect((await again(first)).project.name).toBe('After');
	});

	it('keeps what is edited while the next one is opened', async () => {
		const { studio, first, second } = await twoSongs();
		const opening = studio.library.open(second);
		await vi.advanceTimersByTimeAsync(2);
		expect(studio.project.id).toBe(first);
		expect(studio.edits.setName('Meanwhile')).toBe(true);
		expect(await during(opening)).toBe(true);
		expect(studio.project.id).toBe(second);
		await during(studio.library.open(first));
		expect(studio.project.name).toBe('Meanwhile');
	});

	it('nor is one closed for good that can’t be deleted', async () => {
		const { studio, first } = await twoSongs();
		browser.database.failCommit = 'UnknownError';
		expect(await during(studio.library.remove(first))).toBe(false);
		browser.database.failCommit = null;
		expect([studio.project.id, studio.canEdit]).toEqual([first, true]);
		studio.edits.setName('After');
		await during(studio.save());
		expect((await again(first)).project.name).toBe('After');
	});

	it('also when it can’t be opened again either: what is edited is stored once it can', async () => {
		const { studio, first } = await twoSongs();
		const projects = await import('../store/projects');
		const { openProject } = projects;
		let broken = true;
		vi.spyOn(projects, 'openProject').mockImplementation((...a) =>
			broken ? Promise.reject(new DOMException('', 'UnknownError')) : openProject(...a)
		);
		browser.database.failCommit = 'UnknownError';
		expect(await during(studio.library.remove(first))).toBe(false);
		browser.database.failCommit = null;
		expect([studio.project.id, studio.canEdit]).toEqual([first, true]);
		expect(studio.edits.setName('After')).toBe(true);
		await during(studio.save());
		expect([studio.saving, studio.canEdit, studio.wouldLose]).toEqual(['failed', true, true]);
		broken = false;
		await during(Promise.all([studio.save(), studio.save()]));
		expect([studio.saving, studio.canEdit, studio.wouldLose]).toEqual(['saved', true, false]);
		expect(studio.edits.setName('Later')).toBe(true);
		await during(studio.save());
		expect([studio.saving, studio.canEdit]).toEqual(['saved', true]);
		expect((await again(first)).project.name).toBe('Later');
	});

	it('nor one that only the page has, as the browser keeps nothing', async () => {
		browser.database.limit = -1;
		const { studio } = await tabOf();
		expect([studio.saving, studio.canEdit]).toEqual(['never', true]);
		expect(await during(studio.library.remove(studio.project.id))).toBe(false);
		expect([studio.saving, studio.readOnly]).toEqual(['never', null]);
		expect(studio.edits.setName('After')).toBe(true);
	});
});

describe('a copy of a project another tab has taken', () => {
	it('has the song a job put into that one while the copy was made', async () => {
		const tab = await tabOf({ short: true });
		const { studio, hold } = tab;
		const { id } = studio.project;
		const projects = await import('../store/projects');
		let write!: () => void;
		hold.until = new Promise<void>((done) => (write = done));
		const job = studio.queue.makeSong({ takes: 1 })!;
		await during(until('it is under way', () => hold.asked === 1));
		expect(await during((await again(id)).library.takeOver())).toBe(true);
		expect(studio.readOnly).toBe('lost');
		const { createProject } = projects;
		vi.spyOn(projects, 'createProject').mockImplementationOnce(async (p) => {
			await createProject(p);
			write();
			await until('the song is there', () => !studio.queue.busy);
		});
		expect(await during(studio.library.saveCopy())).toBe(true);
		expect([job.status, studio.project.id === id]).toEqual(['done', false]);
		expect(studio.project.songs).toHaveLength(1);
		// it is stored by itself
		await ctx.run(1);
		expect((await again(studio.project.id)).project.songs).toHaveLength(1);
	});
});

describe('a recording under way', () => {
	const ways: [string, (t: StudioTab & { second: string }) => Promise<unknown>][] = [
		['another is opened', ({ studio, second }) => studio.library.open(second)],
		['a new one is made', ({ studio }) => studio.library.create()],
		[
			'one is brought in',
			async ({ studio }) => {
				const { packProject } = await import('../store/file');
				const packed = await packProject({ ...studio.project, name: 'From a file' });
				return studio.library.importFile(await packed.blob());
			}
		]
	];
	it.each(ways)('is kept in its project when %s', async (_, go) => {
		const tab = await twoSongs();
		await sing(tab);
		expect(await during(go(tab))).toBe(true);
		const { studio } = tab;
		expect(studio.project.id).not.toBe(tab.first);
		expect(clipsOf(studio.project)).toHaveLength(0);
		expect([studio.intake.recording, live]).toEqual(['closed', false]);
		await during(studio.library.open(tab.first));
		expect(clipsOf(studio.project)).toHaveLength(1);
	});

	it('is kept when it had just been stopped, too', async () => {
		const tab = await twoSongs();
		await sing(tab);
		const stopping = tab.studio.intake.stop();
		expect(tab.studio.intake.recording).toBe('storing');
		// closing the page now would lose it
		expect(tab.studio.wouldLose).toBe(true);
		await during(tab.studio.library.open(tab.second));
		expect(await during(stopping)).not.toBe(null);
		await during(tab.studio.library.open(tab.first));
		expect(clipsOf(tab.studio.project)).toHaveLength(1);
	});

	it('ends with a project that is deleted, and goes on when it is another', async () => {
		const tab = await twoSongs();
		const { studio } = tab;
		await sing(tab);
		await during(studio.library.remove(tab.second));
		expect(studio.intake.recording).toBe('recording');
		await during(studio.library.remove(tab.first));
		expect([studio.intake.recording, live]).toEqual(['closed', false]);
		expect(studio.intake.problem).toBe(null);
	});

	it('is not taken for what nothing uses, when room is made while it is stored', async () => {
		const tab = await twoSongs();
		const { studio, modules } = tab;
		await sing(tab);
		const { written, go } = holdSound(modules);
		const stopping = studio.intake.stop();
		await during(written);
		expect(await during(studio.sweep())).toBe(0);
		go();
		expect(await during(stopping)).not.toBe(null);
		const sounds = studio.project.assets.map((a) => a.id);
		expect(sounds).toHaveLength(1);
		expect(await during(modules.assets.missingSounds(sounds))).toEqual([]);
	});

	it('that can’t be stored keeps its project open', async () => {
		const tab = await twoSongs();
		await sing(tab);
		browser.disk.limit = browser.database.limit = 0;
		expect(await during(tab.studio.library.open(tab.second))).toBe(false);
		expect(tab.studio.project.id).toBe(tab.first);
		expect(tab.studio.library.problem?.code).toBe('storage-full');
		// asked again it is no other: what was sung is still there to be lost
		expect(await during(tab.studio.library.open(tab.second))).toBe(false);
		expect(tab.studio.wouldLose).toBe(true);
		browser.disk.limit = browser.database.limit = Infinity;
		expect(await during(tab.studio.library.open(tab.second))).toBe(true);
		expect(tab.studio.wouldLose).toBe(false);
		await during(tab.studio.library.open(tab.first));
		expect(clipsOf(tab.studio.project)).toHaveLength(1);
	});

	it('that can’t be stored is not left behind by a copy, nor by taking the project over', async () => {
		const tab = await twoSongs();
		const { studio } = tab;
		await sing(tab);
		const other = await again(tab.first);
		expect(await during(other.library.takeOver())).toBe(true);
		browser.disk.limit = 0;
		expect(await during(studio.intake.stop())).toBe(null);
		for (const leave of [() => studio.library.saveCopy(), () => studio.library.takeOver()]) {
			expect(await during(leave())).toBe(false);
			expect(studio.library.problem?.code).toBe('storage-full');
			expect([studio.project.id, studio.wouldLose]).toEqual([tab.first, true]);
		}
		browser.disk.limit = Infinity;
		expect(await during(studio.library.saveCopy())).toBe(true);
		expect(clipsOf(studio.project)).toHaveLength(1);
		expect(studio.wouldLose).toBe(false);
	});

	it('that can’t be stored is given up by who leaves all the same, or throws it away', async () => {
		const tab = await twoSongs();
		const { studio } = tab;
		browser.disk.limit = 0;
		await sing(tab);
		await during(studio.intake.stop());
		expect(studio.wouldLose).toBe(true);
		await during(studio.intake.discard());
		expect([studio.wouldLose, studio.intake.unstored]).toEqual([false, null]);
		await sing(tab);
		expect(await during(studio.library.open(tab.second, { discard: true }))).toBe(true);
		expect([studio.wouldLose, studio.intake.unstored]).toEqual([false, null]);
		expect(clipsOf(studio.project)).toHaveLength(0);
	});

	it('can still be kept as a copy when another tab has taken the project', async () => {
		const tab = await twoSongs();
		const { studio } = tab;
		await sing(tab);
		const other = await again(tab.first);
		expect(await during(other.library.takeOver())).toBe(true);
		// neither the page nor the project is left without a word
		expect(await during(studio.library.open(tab.second))).toBe(false);
		expect(studio.library.problem?.code).toBe('read-only');
		expect([studio.readOnly, studio.wouldLose]).toEqual(['lost', true]);
		expect(await during(studio.library.saveCopy())).toBe(true);
		expect(clipsOf(studio.project)).toHaveLength(1);
		expect([studio.canEdit, studio.wouldLose]).toEqual([true, false]);
	});
});

/** The browser reads every sound file as a second of the same, and takes its time. */
function decoding(wait: () => Promise<void>) {
	const samples = new Float32Array(48000).fill(0.1);
	const sound = { length: 48000, duration: 1, numberOfChannels: 1, getChannelData: () => samples };
	const decodeAudioData = () => wait().then(() => sound);
	vi.stubGlobal(
		'OfflineAudioContext',
		class {
			decodeAudioData = decodeAudioData;
		}
	);
}

describe('a sound file on its way in', () => {
	it('is in the song, to keep as a copy, though another tab took it meanwhile', async () => {
		const { studio, first } = await twoSongs();
		let decoded!: () => void;
		const wait = new Promise<void>((done) => (decoded = done));
		decoding(() => wait);
		const importing = studio.intake.importSound(new File(['sound'], 'take.wav'));
		const other = await again(first);
		expect(await during(other.library.takeOver())).toBe(true);
		decoded();
		expect(await during(importing)).not.toBe(null);
		expect(clipsOf(studio.project)).toHaveLength(1);
		expect(studio.saveProblem?.ways).toEqual(['copy']);
	});

	it('and all that were dropped with it are put into that song before another is opened', async () => {
		const { studio, first, second } = await twoSongs();
		decoding(() => new Promise((done) => setTimeout(done, 30)));
		vi.doMock('./studio.svelte', () => ({ studio }));
		const { bring } = await import('../ui/shared/bring.svelte');
		vi.doUnmock('./studio.svelte');
		const names = ['drums', 'bass', 'guitar', 'keys', 'voice'];
		const bringing = bring(names.map((name) => new File(['sound'], `${name}.wav`)));
		expect(await during(studio.library.open(second))).toBe(true);
		expect(await during(bringing)).toHaveLength(5);
		expect([clipsOf(studio.project).length, studio.intake.problem]).toEqual([0, null]);
		await during(studio.library.open(first));
		expect(clipsOf(studio.project)).toHaveLength(5);
	});
});

describe('another project', () => {
	it('has nothing of what was recorded last, nor of the mix for it', async () => {
		const tab = await twoSongs();
		const { studio } = tab;
		await sing(tab);
		await during(studio.intake.stop());
		expect(studio.intake.last).not.toBe(null);
		studio.headphones.set(GUIDE, { on: false, level: -12 });
		studio.headphones.tuneOn = false;
		studio.headphones.tuneDb = -20;
		await during(studio.library.open(tab.second));
		const { headphones, intake } = studio;
		expect(intake.last).toBe(null);
		expect([headphones.isOn(GUIDE), headphones.levelOf(GUIDE)]).toEqual([true, 0]);
		expect([headphones.tuneOn, headphones.changed]).toEqual([true, false]);
	});
});
