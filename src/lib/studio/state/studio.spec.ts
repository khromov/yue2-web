import { afterEach, describe, expect, it, vi } from 'vitest';
import { driftOf, scoreOf } from '../make/solo';
import type { Project } from '../model';
import type { StudioJob } from './queue.svelte';
import { TestStorage } from '../store/test-storage';
import { holdSound, studioTab, until, type StudioTab } from './test-rig';

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** A failure is written to the console as well: these are meant. */
const quietly = () => vi.spyOn(console, 'error').mockImplementation(() => {});
const idle = ({ studio }: StudioTab) => until('the queue is done', () => !studio.queue.busy);
const saved = ({ studio }: StudioTab) => until('it is saved', () => studio.saving === 'saved');
const takesOf = (p: Project) => p.tracks.flatMap((t) => t.clips.flatMap((c) => c.takes));
const kinds = (p: Project) => p.tracks.map((t) => t.kind);
const isSilent = (p: Project) => p.tracks.every((t) => t.clips.every((c) => c.active === null));

describe('projects', () => {
	it('begin with a song that is stored, and with it again the next time', async () => {
		const browser = new TestStorage();
		const localStorage = new Map<string, string>();
		const { studio } = await studioTab(browser, { localStorage });
		expect([studio.status, studio.canEdit, studio.saving]).toEqual(['ready', true, 'saved']);
		expect(studio.project.sections.length).toBe(6);
		expect(studio.library.list!.map((p) => p.id)).toEqual([studio.project.id]);
		const { id } = studio.project;
		studio.edits.setName('Mine');
		await studio.save();
		await studio.library.create();
		expect(studio.project.sections.length).toBe(1);
		// the one that was open last is the one to begin with
		await studio.library.open(id);
		const again = await studioTab(browser, { localStorage });
		expect(again.studio.project.name).toBe('Mine');
		expect(again.studio.library.list!.length).toBe(2);
	});

	it('are saved by themselves a moment after an edit, and once more for what came meanwhile', async () => {
		const tab = await studioTab(new TestStorage());
		const { studio } = tab;
		studio.edits.setTempo(90);
		expect(studio.saving).toBe('waiting');
		const saving = studio.save();
		expect(studio.saving).toBe('saving');
		studio.edits.setTempo(91);
		await saving;
		expect(studio.saving).toBe('waiting');
		await saved(tab);
		studio.edits.setName('Mine');
		await studio.save();
		expect(studio.library.list![0]).toMatchObject({ name: 'Mine', bars: 40 });
		studio.undo();
		await studio.library.duplicate(studio.project.id);
		const copy = studio.library.list!.find((p) => p.id !== studio.project.id)!;
		expect(copy.name).toBe('Nearly there, copy');
		await studio.library.open(copy.id);
		expect(studio.project.tempo).toBe(91);
	});

	it('can only be looked at where another tab has them, until this one takes over', async () => {
		const browser = new TestStorage();
		const first = await studioTab(browser);
		const { id } = first.studio.project;
		const second = await studioTab(browser, { address: { project: id } });
		expect([second.studio.readOnly, second.studio.canEdit]).toEqual(['busy', false]);
		expect(second.studio.edits.setTempo(90)).toBe(false);
		expect(second.studio.queue.whyNot(second.studio.queue.songOrder())).toBe('read-only');
		expect(second.studio.queue.makeSong()).toBe(null);

		// what the first one has not stored yet it can keep as a copy
		first.studio.edits.setTempo(77);
		expect(await second.studio.library.takeOver()).toBe(true);
		expect(second.studio.canEdit).toBe(true);
		await until('the first one knows', () => first.studio.readOnly === 'lost');
		expect([first.studio.saving, first.studio.saveProblem?.code]).toEqual(['failed', 'read-only']);
		expect(first.studio.edits.setTempo(78)).toBe(false);
		expect(await first.studio.library.saveCopy()).toBe(true);
		expect(first.studio.project).toMatchObject({ tempo: 77, name: 'Nearly there, copy' });
		expect([first.studio.canEdit, first.studio.project.id === id]).toEqual([true, false]);
	});

	it('say when there is no room, keep what was edited, and store it when there is', async () => {
		const browser = new TestStorage();
		const tab = await studioTab(browser);
		const { studio } = tab;
		browser.database.failCommit = 'QuotaExceededError';
		studio.edits.setTempo(90);
		// one more try after what can be made again was cleared
		const fail = setInterval(() => (browser.database.failCommit = 'QuotaExceededError'));
		await until('saving failed', () => studio.saving === 'failed');
		expect(studio.saveProblem).toMatchObject({
			code: 'storage-full',
			ways: ['free-space', 'retry']
		});
		// leaving it now would lose the edit
		const { id } = studio.project;
		expect(await studio.library.create()).toBe(false);
		expect([studio.project.id, studio.library.problem?.code]).toEqual([id, 'storage-full']);
		clearInterval(fail);
		browser.database.failCommit = null;
		await studio.save();
		expect([studio.saving, studio.saveProblem]).toEqual(['saved', null]);
	});

	it('are deleted, and one is always open', async () => {
		const { studio } = await studioTab(new TestStorage());
		const first = studio.project.id;
		await studio.library.create();
		const second = studio.project.id;
		expect(await studio.library.remove(second)).toBe(true);
		expect(studio.project.id).toBe(first);
		expect(await studio.library.remove(first)).toBe(true);
		expect(studio.library.list!.length).toBe(1);
		expect([studio.canEdit, studio.project.sections.length]).toEqual([true, 1]);
	});

	it('that the address names and that are gone give way to another, and it is said', async () => {
		const { studio } = await studioTab(new TestStorage(), { address: { project: 'gone' } });
		expect([studio.askedForGone, studio.project.name]).toEqual([true, 'Nearly there']);
	});

	it('last as long as the page where the browser stores nothing', async () => {
		const browser = new TestStorage();
		browser.database.limit = -1;
		const { studio } = await studioTab(browser);
		expect([studio.saving, studio.saveProblem?.code, studio.canEdit]).toEqual([
			'never',
			'no-storage',
			true
		]);
		expect(studio.edits.setTempo(90)).toBe(true);
		expect(studio.queue.whyNot(studio.queue.songOrder())).toBe('no-storage');
	});
});

describe('the history', () => {
	it('undoes edits one by one, those of one thing together', async () => {
		const { studio } = await studioTab(new TestStorage());
		const { id } = studio.project.sections[1];
		const words = studio.project.sections[1].lyrics;
		for (const text of ['a', 'ab', 'abc']) studio.edits.setLyrics(id, text);
		studio.edits.setKey('C');
		expect(studio.undoLabel).toBe('key');
		studio.undo();
		expect([studio.undoLabel, studio.redoLabel]).toEqual(['lyrics', 'key']);
		studio.undo();
		expect(studio.project.sections[1].lyrics).toBe(words);
		expect([studio.undoLabel, studio.undo()]).toEqual([null, false]);
		studio.redo();
		expect(studio.project.sections[1].lyrics).toBe('abc');
		// a drag that ended is a step of its own
		studio.edits.setTempo(90);
		studio.edits.end();
		studio.edits.setTempo(95);
		studio.undo();
		expect(studio.project.tempo).toBe(90);
	});
});

describe('a tag that is heard more', () => {
	it('keeps its strength while it is retyped, and not when it is typed again later', async () => {
		const { studio } = await studioTab(new TestStorage());
		const type = (...lines: string[]) => lines.forEach((line) => studio.edits.setStyle(line));
		const strengths = () => studio.project.strongTags?.map((s) => `${s.tag} ${s.weight}`);
		type('pop, saxophone');
		studio.edits.end();
		expect(studio.edits.setTagStrength('saxophone', 2)).toBe(true);
		expect(studio.undoLabel).toBe('strength');

		type('pop, saxophon', 'pop, saxopho');
		expect(strengths()).toBeUndefined();
		type('pop, saxophon', 'pop, saxophone');
		expect(strengths()).toEqual(['saxophone 2']);

		// gone when the field was left, and back with undo alone
		type('pop, sax');
		studio.edits.end();
		type('pop, saxophone');
		expect(strengths()).toBeUndefined();
		studio.edits.end();
		studio.undo();
		studio.undo();
		expect([studio.project.style, strengths()]).toEqual(['pop, saxophone', ['saxophone 2']]);
		studio.undo();
		expect(strengths()).toBeUndefined();

		// taken off by hand, it does not come back with the next letter
		studio.redo();
		type('pop, saxophon');
		type('pop, saxophone');
		studio.edits.setTagStrength('saxophone', 0);
		type('pop, saxophone, d');
		expect(strengths()).toBeUndefined();
	});
});

describe('making the song', () => {
	it('puts its stems on every section, and that they are heard is one step to undo', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		expect(studio.pending).toEqual([{ first: 0, last: 5 }]);
		const job = studio.queue.makeSong({ takes: 2 })!;
		expect([job.status, job.takes, studio.queue.running === null]).toEqual(['waiting', 2, true]);
		await idle(tab);
		expect([job.status, job.error, job.songIds.length]).toEqual(['done', null, 2]);
		expect(kinds(studio.project)).toEqual(['vocals', 'drums', 'bass', 'other']);
		expect(studio.project.tracks[0].clips.length).toBe(6);
		expect(studio.project.tracks[0].clips[0].takes.length).toBe(2);
		expect(studio.sectionStates.map((s) => [s.silent, s.reasons.length])).toEqual(
			studio.project.sections.map(() => [false, 0])
		);
		expect(studio.pending).toEqual([]);
		// the first of the two plays
		const playing = studio.project.tracks[0].clips[0];
		const active = playing.takes.find((t) => t.id === playing.active)!;
		expect(active.origin).toEqual({ type: 'split', songId: job.songIds[0] });
		expect(studio.undoLabel).toBe('made.song');
		const ids = takesOf(studio.project).map((t) => t.id);
		studio.undo();
		expect([isSilent(studio.project), studio.undoLabel, studio.looseSongs]).toEqual([
			true,
			null,
			[]
		]);
		expect(studio.pending).toEqual([{ first: 0, last: 5 }]);
		// the takes stay to be chosen, the very same ones, also when an edit has emptied redo
		studio.edits.setName('Edited');
		expect([takesOf(studio.project).map((t) => t.id), studio.redoLabel]).toEqual([ids, null]);
		expect(ids.length).toBe(4 * 6 * 2);
		studio.undo();
		studio.redo();
		// all of it is in storage, so that another visit has it
		await saved(tab);
		const { missing } = studio.found;
		expect(missing).toEqual([]);
	});

	it('goes on beside the person: what was edited meanwhile stays, and is undone first', async () => {
		// not one by one after the song: a word is taken back without silencing it
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, hold } = tab;
		let go = () => {};
		hold.until = new Promise<void>((done) => (go = done));
		studio.queue.makeSong();
		await until('the engine is at it', () => hold.asked === 1);
		expect(studio.queue.running?.step).toMatchObject({ id: 'write', status: 'doing' });
		studio.edits.setName('Edited');
		studio.edits.setLyrics(studio.project.sections[1].id, 'Other words now');
		go();
		await idle(tab);
		expect(studio.project.name).toBe('Edited');
		expect(kinds(studio.project)).toEqual(['vocals', 'drums', 'bass', 'other']);
		// made for the words of before
		const [, voice] = studio.project.tracks[0].clips;
		expect(studio.staleReasons(voice.id)).toEqual(['lyrics']);
		expect(studio.undoLabel).toBe('lyrics');
		studio.undo();
		expect([studio.staleReasons(voice.id), studio.undoLabel]).toEqual([[], 'name']);
		studio.undo();
		expect([isSilent(studio.project), studio.undoLabel]).toEqual([false, 'made.song']);
		studio.undo();
		expect([isSilent(studio.project), takesOf(studio.project).length]).toEqual([true, 4 * 6]);
	});

	it('lands in the project it was asked in, though another one is open', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, hold } = tab;
		const { id } = studio.project;
		let go = () => {};
		hold.until = new Promise<void>((done) => (go = done));
		const job = studio.queue.makeSong()!;
		await until('the engine is at it', () => hold.asked === 1);
		studio.edits.setTempo(99);
		await studio.library.create();
		go();
		await idle(tab);
		expect([job.status, job.error]).toEqual(['done', null]);
		expect(studio.project.tracks).toEqual([]);
		await studio.library.open(id);
		expect([studio.project.tempo, studio.project.tracks.length]).toEqual([99, 4]);
		expect(studio.sectionStates.every((s) => s.reasons.includes('tempo'))).toBe(true);
	});

	it('waits for the quick song’s page to be done with the GPU', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, hold, modules } = tab;
		const done = await modules.client.takeGpu('quick');
		const job = studio.queue.makeSong()!;
		await until('it waits', () => modules.client.waitsForGpu('studio'));
		expect([job.status, studio.gpu, hold.asked]).toEqual(['waiting', 'quick', 0]);
		done();
		await idle(tab);
		expect([job.status, studio.gpu]).toEqual(['done', null]);
	});
});

describe('the queue', () => {
	it('does one after the other, takes a waiting one out, and stops the one under way', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, hold } = tab;
		hold.until = new Promise(() => {});
		const [a, b, c] = [1, 2, 3].map(() => studio.queue.makeSong()!);
		await until('the engine is at it', () => hold.asked === 1);
		expect([a, b, c].map((j) => [j.status, studio.queue.placeOf(j)])).toEqual([
			['running', 0],
			['waiting', 0],
			['waiting', 1]
		]);
		studio.queue.cancel(b.id);
		expect([studio.queue.jobs.length, studio.queue.waiting]).toEqual([2, [c]]);
		studio.queue.cancel(c.id);
		hold.until = null;
		expect(studio.queue.jobs).toEqual([a]);
	});

	it('keeps the takes that were made when a later one fails, and makes only the rest again', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, tools } = tab;
		quietly();
		const music = tools.engine.music.bind(tools.engine);
		let calls = 0;
		const asked: number[] = [];
		tools.engine.music = (...a) => {
			asked.push(a[0].request.lmSeed);
			return ++calls === 2 ? Promise.reject(new Error('The GPU device was lost.')) : music(...a);
		};
		const job = studio.queue.makeSong({ takes: 3 })!;
		await idle(tab);
		expect([job.status, job.error?.code, job.error?.ways]).toEqual([
			'failed',
			'gpu-lost',
			['retry']
		]);
		expect(studio.project.tracks[0].clips[0].takes.length).toBe(1);
		studio.queue.retry(job.id);
		await idle(tab);
		expect([job.status, calls]).toEqual(['done', 4]);
		// a failure may be the seed's own: the same one is not tried twice
		expect(new Set(asked).size).toBe(4);
		expect(studio.project.tracks[0].clips[0].takes.length).toBe(3);
		const seeds = studio.project.songs.map((s) => s.request.lmSeed);
		expect(new Set(seeds).size).toBe(3);
		// one step for both tries
		studio.undo();
		expect([isSilent(studio.project), studio.undoLabel]).toEqual([true, null]);
		expect(studio.project.tracks[0].clips[0].takes.length).toBe(3);
	});

	it('forgets what didn’t work once the same has been made, and nothing else', async () => {
		quietly();
		const { studio, hold } = await studioTab(new TestStorage(), { short: true });
		const fail = async (ask: () => StudioJob | null) => {
			hold.until = Promise.reject(new Error('a blip'));
			hold.until.catch(() => {});
			const job = ask()!;
			await until('it failed', () => job.status === 'failed');
			hold.until = null;
			return job;
		};
		const verse = { first: 1, last: 1 };
		const song = await fail(() => studio.queue.makeSong({ takes: 1 }));
		const part = await fail(() => studio.queue.makeSections(verse, { takes: 1 }));
		const bass = await fail(() => studio.queue.makeStem(null, verse, { stem: 'bass', takes: 1 }));
		expect(studio.queue.failed).toEqual([song, part, bass]);
		// less than the song: that is still to be made
		const again = studio.queue.makeSections(verse, { takes: 1 })!;
		await until('it is made', () => again.status === 'done');
		expect(studio.queue.failed).toEqual([song, bass]);
		const all = studio.queue.makeSong({ takes: 1 })!;
		await until('it is made', () => all.status === 'done');
		// an instrument alone is something else
		expect(studio.queue.failed).toEqual([bass]);
	});

	it('empties the line with one key, and what is under way goes on', async () => {
		const { studio, hold } = await studioTab(new TestStorage(), { short: true });
		let go = () => {};
		hold.until = new Promise<void>((done) => (go = done));
		const job = studio.queue.makeSong({ takes: 1 })!;
		studio.queue.makeSong();
		studio.queue.makeSections({ first: 0, last: 0 });
		await until('the engine is at it', () => hold.asked === 1);
		studio.queue.cancelWaiting();
		expect(studio.queue.jobs).toEqual([job]);
		go();
		await until('it is made', () => job.status === 'done');
	});

	it('begins anew from the project as it is, when nothing was made before it failed', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, tools } = tab;
		quietly();
		const music = tools.engine.music.bind(tools.engine);
		tools.engine.music = () => Promise.reject(new Error('The model stopped before the end'));
		const job = studio.queue.makeSong()!;
		await idle(tab);
		expect([job.status, job.error?.code, job.step?.status]).toEqual([
			'failed',
			'ended-early',
			'failed'
		]);
		studio.edits.setTempo(120);
		tools.engine.music = music;
		studio.queue.retry(job.id);
		await idle(tab);
		expect(job.status).toBe('done');
		expect(studio.sectionStates.every((s) => !s.reasons.length)).toBe(true);
	});

	it('tries again after another project was opened, in the one it was asked in', async () => {
		quietly();
		const browser = new TestStorage();
		const tab = await studioTab(browser, { short: true });
		const { studio, hold } = tab;
		const { id } = studio.project;
		hold.until = Promise.reject(new Error('a blip'));
		const job = studio.queue.makeSong({ takes: 1 })!;
		await until('it failed', () => job.status === 'failed');
		hold.until = null;
		await studio.library.create();
		const other = studio.project.id;
		studio.queue.retry(job.id);
		await idle(tab);
		expect([job.status, job.error]).toEqual(['done', null]);
		expect([studio.project.id, takesOf(studio.project)]).toEqual([other, []]);
		await studio.library.open(id);
		expect(takesOf(studio.project).length).toBeGreaterThan(0);
	});

	it('says so when the project of what is tried again is gone, or another tab has it', async () => {
		quietly();
		const browser = new TestStorage();
		const { studio, hold } = await studioTab(browser, { short: true });
		const { id } = studio.project;
		hold.until = Promise.reject(new Error('a blip'));
		const job = studio.queue.makeSong({ takes: 1 })!;
		await until('it failed', () => job.status === 'failed');
		await studio.library.create();
		const second = await studioTab(browser, { address: { project: id } });
		const failed = () => until('it failed again', () => job.status === 'failed');
		studio.queue.retry(job.id);
		await failed();
		expect(job.error?.code).toBe('project-busy');
		await second.studio.library.remove(id);
		studio.queue.retry(job.id);
		await failed();
		expect(job.error?.code).toBe('project-gone');
	});

	it('says why something can’t be made instead of trying', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		const [intro] = studio.project.sections;
		const voice = studio.queue.stemOrder(null, { first: 0, last: 0 }, { stem: 'vocals' })!;
		expect(studio.queue.whyNot(voice)).toBe('nothing-to-sing');
		for (const s of studio.project.sections) studio.edits.removeSection(s.id);
		expect(studio.queue.whyNot(studio.queue.songOrder())).toBe('no-sections');
		studio.undo();
		// what it was for went while it waited
		const { hold } = tab;
		let go = () => {};
		hold.until = new Promise<void>((done) => (go = done));
		while (studio.project.sections.length < 2) studio.undo();
		studio.queue.makeSong();
		const job = studio.queue.makeSections({ first: 1, last: 1 })!;
		await until('the engine is at it', () => hold.asked === 1);
		studio.edits.removeSection(job.sectionIds[0]);
		go();
		await idle(tab);
		expect([job.status, job.refusal, intro.kind]).toEqual(['failed', 'gone', 'intro']);
	});
});

describe('room', () => {
	const there = ({ modules }: StudioTab, p: Project) =>
		modules.assets
			.missingSounds(p.assets.map((a) => a.id))
			.then((gone) => p.assets.length - gone.length);

	it('is there as soon as a song just made is deleted, and what is still needed stays', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		studio.queue.makeSong({ takes: 1 });
		await idle(tab);
		const kept = studio.project;
		await studio.library.create();
		await studio.library.duplicate(kept.id);
		await studio.library.remove(kept.id);
		// the copy plays them
		expect(await studio.sweep()).toBe(0);
		expect(await there(tab, kept)).toBe(kept.assets.length);
		await studio.library.remove(studio.library.list!.find((p) => p.bars > 1)!.id);
		expect(await studio.sweep()).toBeGreaterThan(0);
		expect(await there(tab, kept)).toBe(0);
	});

	it('is not made of what undo can bring back', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		studio.queue.makeSong({ takes: 1 });
		await idle(tab);
		const made = studio.project;
		studio.edit('delete', (p) => ({ ...p, tracks: [], songs: [], assets: [] }));
		expect(await studio.sweep()).toBe(0);
		expect(await there(tab, made)).toBe(made.assets.length);
	});

	it('is not made of what a job under way has written', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, modules } = tab;
		// its sound is there, and the project hears of it when the latents are too
		let written!: () => void;
		const wait = new Promise<void>((done) => (written = done));
		const { writeLatents } = modules.assets;
		const writing = vi
			.spyOn(modules.assets, 'writeLatents')
			.mockImplementationOnce(async (...a) => {
				await wait;
				return writeLatents(...a);
			});
		const job = studio.queue.makeSong({ takes: 1 })!;
		await until('its sound is written', () => writing.mock.calls.length > 0);
		expect(studio.project.songs).toEqual([]);
		expect(await studio.sweep()).toBe(0);
		written();
		await idle(tab);
		expect([job.status, job.error]).toEqual(['done', null]);
		expect(await there(tab, studio.project)).toBe(studio.project.assets.length);
	});

	it('is not made of a sound file on its way in', async () => {
		const tab = await studioTab(new TestStorage());
		const { studio, modules } = tab;
		const samples = new Float32Array(48000).fill(0.1);
		const sound = {
			length: 48000,
			duration: 1,
			numberOfChannels: 1,
			getChannelData: () => samples
		};
		vi.stubGlobal(
			'OfflineAudioContext',
			class {
				decodeAudioData = () => Promise.resolve(sound);
			}
		);
		const { written, go } = holdSound(modules);
		const importing = studio.intake.importSound(new File(['sound'], 'take.wav'));
		await written;
		expect(await studio.sweep()).toBe(0);
		go();
		expect(await importing).not.toBe(null);
		expect(await there(tab, studio.project)).toBe(1);
	});

	it('is not made of what a job that failed goes on from, unless its project is deleted', async () => {
		quietly();
		const browser = new TestStorage();
		const tab = await studioTab(browser, { short: true });
		const { studio, hold } = tab;
		const { id } = studio.project;
		const failing = async () => {
			await studio.library.open(id);
			let write!: () => void;
			hold.until = new Promise<void>((done) => (write = done));
			const job = studio.queue.makeSong({ takes: 1 })!;
			await studio.library.open(other);
			// the song is made, and there is no room to put it into its project
			browser.database.limit = -1;
			write();
			await idle(tab);
			browser.database.limit = Infinity;
			expect([job.status, job.error?.code]).toEqual(['failed', 'storage-full']);
			return job;
		};
		await studio.library.create();
		const other = studio.project.id;
		const job = await failing();
		expect(await studio.sweep()).toBe(0);
		studio.queue.retry(job.id);
		await idle(tab);
		expect([job.status, job.error]).toEqual(['done', null]);
		await studio.library.open(id);
		expect(await there(tab, studio.project)).toBe(studio.project.assets.length);
		await failing();
		await studio.library.remove(id);
		expect(await studio.sweep()).toBeGreaterThan(0);
		expect(await tab.modules.files.listFiles()).toEqual([]);
	});

	it('keeps a sound there was no room for, and a second try only stores it', async () => {
		quietly();
		const browser = new TestStorage();
		const tab = await studioTab(browser, { short: true });
		const { studio, hold } = tab;
		let write!: () => void;
		hold.until = new Promise<void>((done) => (write = done));
		const job = studio.queue.makeSong({ takes: 1 })!;
		browser.disk.limit = 0;
		write();
		await idle(tab);
		expect([job.status, job.error?.code, hold.asked]).toEqual(['failed', 'storage-full', 1]);
		// the sound in it names nothing storage has to keep
		expect(await studio.sweep()).toBe(0);
		studio.queue.retry(job.id);
		await idle(tab);
		expect([job.status, hold.asked]).toEqual(['failed', 1]);
		browser.disk.limit = Infinity;
		studio.queue.retry(job.id);
		await idle(tab);
		expect([job.status, hold.asked, job.work.unstored]).toEqual(['done', 1, null]);
		expect(studio.sectionStates.every((s) => !s.silent)).toBe(true);
	});

	it('brings a section that was deleted meanwhile back, together with the takes made for it', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, hold } = tab;
		studio.queue.makeSong({ takes: 1 });
		await idle(tab);
		const [verse] = studio.project.sections.slice(1);
		const before = studio.project.sections.map((s) => s.id);
		let write!: () => void;
		hold.until = new Promise<void>((done) => (write = done));
		const job = studio.queue.makeSections({ first: 1, last: 1 }, { takes: 2 })!;
		await until('the engine is at it', () => hold.asked === 2);
		studio.edits.removeSection(verse.id);
		expect(studio.lastWith([before[0]])).toBeNull();
		write();
		await idle(tab);
		expect([job.status, job.songIds.length]).toEqual(['done', 2]);
		const was = studio.lastWith(job.sectionIds)!;
		studio.edits.setTempo(studio.project.tempo + 1);
		studio.edits.bringBack(was, job.sectionIds);
		expect(studio.project.sections.map((s) => s.id)).toEqual(before);
		for (const track of studio.project.tracks) {
			const clip = track.clips.find((c) => c.sectionId === verse.id)!;
			expect(clip.takes).toHaveLength(3);
		}
		studio.undo();
		expect(studio.project.sections).toHaveLength(before.length - 1);
	});

	it('is made of a song that was deleted while it was made', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, hold, modules } = tab;
		let write!: () => void;
		const wait = new Promise<void>((done) => (write = done));
		Object.defineProperty(hold, 'until', { get: () => (hold.asked > 1 ? wait : null) });
		const job = studio.queue.makeSong({ takes: 2 })!;
		await until('the second one is under way', () => hold.asked === 2);
		await studio.library.remove(job.projectId);
		write();
		await idle(tab);
		expect(job.status).toBe('cancelled');
		expect(await studio.sweep()).toBeGreaterThan(0);
		expect(await modules.files.listFiles()).toEqual([]);
	});

	it('is not made of what another tab holds that can only look at its project', async () => {
		const browser = new TestStorage();
		const first = await studioTab(browser, { short: true });
		const { id } = first.studio.project;
		const second = await studioTab(browser, { address: { project: id } });
		expect(second.studio.readOnly).toBe('busy');
		// it is nobody's as far as this tab can tell
		await second.modules.assets.writeSound(new Float32Array(100), 1);
		expect(await first.studio.sweep()).toBe(0);
	});
});

describe('a song that is there', () => {
	it('is split again into other stems, which are heard where the old ones were', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, tools } = tab;
		const song = studio.queue.makeSong()!;
		await idle(tab);
		tools.stems = [
			['vocals', 0.5],
			['drums', 0.25],
			['piano', 0.25]
		];
		const job = studio.queue.splitAgain(song.songIds[0], 'bs-roformer-sw')!;
		expect(job.progress.steps.map((s) => s.id)).toEqual(['split']);
		await idle(tab);
		expect([job.status, tools.music.length]).toEqual(['done', 1]);
		const heard = studio.project.tracks.filter((t) => t.clips.some((c) => c.active));
		expect(heard.map((t) => t.kind).sort()).toEqual(['drums', 'piano', 'vocals']);
		expect(studio.queue.splitAgain('no such song')).toBe(null);
		studio.undo();
		expect(kinds(studio.project)).toEqual(['vocals', 'drums', 'bass', 'other']);
	});

	it('gives a section the tune it was sung to, to keep', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		const { id } = studio.project.sections[1];
		expect(studio.tunes.all[1].from).toBe('guide');
		studio.queue.makeSong();
		await idle(tab);
		const { notes, from } = studio.tunes.all[1];
		expect([from, notes.length > 4]).toEqual(['sung', true]);
		studio.edits.setTune(id, notes);
		expect(studio.tunes.all[1]).toEqual({ notes: studio.project.sections[1].melody, from: 'own' });
		// it is what was sung: nothing is out of date
		expect(studio.sectionStates[1].reasons).toEqual([]);
	});
});

describe('sections again', () => {
	it('are made in their song, and are heard at once when what was there is out of date', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, tools } = tab;
		studio.queue.makeSong();
		await idle(tab);
		const chorus = studio.project.sections[2];
		expect(studio.queue.whyNotInPlace({ first: 2, last: 2 })).toBe(null);
		studio.edits.setChord(chorus.id, 0, 4, 'Dm');
		expect(studio.pending).toEqual([{ first: 2, last: 2 }]);
		const job = studio.queue.makeSections({ first: 2, last: 2 }, { takes: 2 })!;
		expect(studio.queue.jobFor({ sectionId: chorus.id })).toBe(job);
		expect(studio.queue.jobFor({ sectionId: studio.project.sections[1].id })).toBe(null);
		await idle(tab);
		expect([job.status, job.notInPlace, job.songIds.length]).toEqual(['done', null, 2]);
		// it went on from the song's own music
		expect(tools.music.slice(1).every((m) => m.keep?.length)).toBe(true);
		expect(studio.pending).toEqual([]);
		const clip = studio.project.tracks[0].clips.find((c) => c.sectionId === chorus.id)!;
		expect(clip.takes.length).toBe(3);
		expect(clip.takes.find((t) => t.id === clip.active)!.origin).toMatchObject({
			songId: job.songIds[0]
		});
		// the others are left alone
		expect(studio.project.tracks[0].clips[0].takes.length).toBe(1);
		studio.undo();
		expect(studio.undoLabel).toBe('chords');
		// one more take of what is up to date is only one more in the lists: nothing to undo
		studio.redo();
		studio.queue.makeSections({ first: 2, last: 2 }, { takes: 1 });
		studio.edits.setLyrics(chorus.id, 'Other words now');
		await idle(tab);
		const of = () => studio.project.tracks[0].clips.find((c) => c.sectionId === chorus.id)!;
		expect([of().takes.length, studio.undoLabel]).toEqual([4, 'lyrics']);
		studio.undo();
		expect([of().takes.length, studio.undoLabel]).toEqual([4, 'made.sections']);
	});

	it('leave a stem of the person’s own choice alone, and are not asked for again because of it', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		studio.queue.makeSong({ takes: 1 });
		await idle(tab);
		const { id } = studio.project.tracks.find((t) => t.kind === 'bass')!;
		studio.queue.makeStem(id, { first: 1, last: 1 }, { takes: 1, use: true });
		await idle(tab);
		studio.edits.setChord(studio.project.sections[1].id, 0, 4, 'E7');
		expect(studio.makePending()).toHaveLength(1);
		await idle(tab);
		// the bass is still for the old chord, and a new take of the band would leave it again
		expect(studio.pending).toEqual([{ first: 1, last: 1 }]);
		expect(studio.makePending()).toEqual([]);
	});

	it('that have changed are made with one key: each run in its song, or the song if there is none', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		const [song, ...none] = studio.makePending();
		expect([song.kind, none, studio.queue.fitFor({ first: 1, last: 1 })]).toEqual([
			'song',
			[],
			null
		]);
		await idle(tab);
		expect(studio.makePending()).toEqual([]);
		for (const i of [1, 2, 4]) studio.edits.setChord(studio.project.sections[i].id, 0, 4, 'E7');
		const jobs = studio.makePending();
		expect(jobs.map((j) => [j.kind, j.sectionIds.length])).toEqual([
			['sections', 2],
			['sections', 1]
		]);
		await idle(tab);
		expect(jobs.map((j) => [j.status, j.notInPlace])).toEqual([
			['done', null],
			['done', null]
		]);
		expect(studio.pending).toEqual([]);
		// the second went on from what the first had made
		const songs = studio.project.songs;
		expect(songs.map((s) => s.parentId)[songs.length - 1]).not.toBe(songs[0].id);
	});

	it('are made by themselves where that can’t be, and it is said why', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, tools } = tab;
		const job = studio.queue.makeSections({ first: 1, last: 1 }, { takes: 1 })!;
		await idle(tab);
		expect([job.status, job.notInPlace]).toEqual(['done', [{ code: 'no-song' }]]);
		expect(tools.music[0].keep).toBe(undefined);
		expect(studio.sectionStates.map((s) => s.silent)).toEqual([
			true,
			false,
			true,
			true,
			true,
			true
		]);
	});

	it('are pulled as hard as asked for this once, and not for good', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, tools } = tab;
		studio.queue.makeSections(
			{ first: 1, last: 1 },
			{ takes: 1, strength: { style: 3, lyrics: 2.5 } }
		);
		await idle(tab);
		const { guidance, request } = tools.music[0];
		const pulls = [request, ...(guidance ?? [])].map((g) => [g.cfgScale, g.cfgLyrics]);
		expect(pulls).toContainEqual([3, 2.5]);
		expect(studio.project.sections[1].strength).toBe(null);
		expect(studio.sectionStates[1].reasons).toEqual([]);
	});
});

describe('a stem alone', () => {
	it('lands on its track with every take, and the best one is heard', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio, tools } = tab;
		const id = studio.edits.addTrack('bass')!;
		// the third is the only one whose beats are sure
		const { fit } = tools.analysis;
		let calls = 0;
		tools.analysis.fit = async (...a) => ({
			...(await fit(...a)),
			confidence: ++calls === 3 ? 0.9 : 0.1
		});
		const job = studio.queue.makeStem(id, { first: 1, last: 2 }, { takes: 3 })!;
		expect([job.stem, job.trackId]).toEqual(['bass', id]);
		await idle(tab);
		expect([job.status, job.error]).toEqual(['done', null]);
		expect(studio.project.tracks.map((t) => t.id)).toEqual([id]);
		const [clip, ...more] = studio.project.tracks[0].clips;
		expect([more.length, clip.takes.length]).toEqual([1, 3]);
		// what was heard of each is kept with it
		const { songs, tempo } = studio.project;
		const scores = songs.map((s) => scoreOf(s, driftOf(s, tempo)));
		expect(songs.map((s) => typeof s.outcome.share)).toEqual(['number', 'number', 'number']);
		const best = songs[scores.indexOf(Math.max(...scores))].id;
		expect(best).toBe(job.songIds[2]);
		expect(clip.takes.find((t) => t.id === clip.active)!.origin).toEqual({
			type: 'solo',
			songId: best
		});
		expect(studio.undoLabel).toBe('made.stem');
		studio.undo();
		expect([isSilent(studio.project), takesOf(studio.project).length]).toEqual([true, 2 * 3]);
	});

	it('is heard at once only where what plays is out of date, and not for its tags in another order', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		studio.queue.makeSong({ takes: 1 });
		await idle(tab);
		const { id, clips } = studio.project.tracks.find((t) => t.kind === 'bass')!;
		const playing = () => studio.project.tracks.find((t) => t.id === id)!.clips[0].active;
		studio.edits.setStyle(studio.project.style.split(', ').reverse().join(', '));
		expect(studio.pending).toEqual([]);
		studio.queue.makeStem(id, { first: 0, last: 0 }, { takes: 1 });
		await idle(tab);
		expect(playing()).toBe(clips[0].active);
		studio.edits.setStyle('metal');
		studio.queue.makeStem(id, { first: 0, last: 0 }, { takes: 1 });
		await idle(tab);
		expect(playing()).not.toBe(clips[0].active);
	});

	it('gives way to the take that was chosen after it, though it has to be measured first', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		studio.queue.makeSong({ takes: 2 });
		await idle(tab);
		const { id } = studio.project.tracks.find((t) => t.kind === 'bass')!;
		studio.queue.makeStem(id, { first: 0, last: 0 }, { takes: 2, use: false });
		await idle(tab);
		const clip = () => studio.project.tracks.find((t) => t.id === id)!.clips[0];
		const before = clip().active;
		const [other] = clip().takes.filter((t) => t.origin.type === 'split' && t.id !== before);
		const [one, two] = clip().takes.filter((t) => t.origin.type === 'solo');
		const choose = async (...takes: (string | null)[]) => {
			await Promise.all(takes.map((take) => studio.edits.chooseTake(clip().id, take)));
			return clip().active;
		};
		expect(await choose(one.id, other.id)).toBe(other.id);
		expect(await choose(one.id, null)).toBe(null);
		expect(await choose(one.id, two.id)).toBe(two.id);
		// also to the one that plays, and to one that came in another way
		expect(await choose(one.id, two.id)).toBe(two.id);
		const choosing = choose(one.id);
		studio.undo();
		const back = clip().active;
		expect([back === two.id, await choosing]).toEqual([false, back]);
		expect(await choose(one.id)).toBe(one.id);
	});

	it('without a style of its own is made with its track’s, and is not out of date by that', async () => {
		const tab = await studioTab(new TestStorage(), { short: true });
		const { studio } = tab;
		const id = studio.edits.addTrack('bass')!;
		studio.edits.setTrackStyle(id, 'solo fretless bass');
		studio.queue.makeStem(id, { first: 1, last: 1 }, { takes: 1, style: ' ' });
		await idle(tab);
		expect(studio.project.songs[0].request.style).toContain('solo fretless bass');
		expect(studio.sectionStates[1].reasons).toEqual([]);
	});

	it('is made from what a recording sings, which is listened to first', async () => {
		const heard = [0, 1.2, 2.4].map((start) => ({
			start: 0.5 + start,
			end: 0.5 + start + 1,
			pitch: 64,
			cents: 0,
			velocity: 0.8,
			confidence: 0.9
		}));
		let ranges: unknown[] = [];
		const tab = await studioTab(new TestStorage(), {
			analysis: {
				hear: (_sound, o) => {
					ranges = [...ranges, o?.range];
					const none = new Float32Array(1200);
					const track = { pitch: none, confidence: none, loudness: none, rate: 100 };
					return Promise.resolve({ notes: heard, tuning: 0, track });
				}
			}
		});
		const { studio, tools, modules } = tab;
		studio.edits.setTempo(100);
		const asset = await modules.assets.writeSound(new Float32Array(48000 * 12), 1);
		const { placeRecording } = await import('./placing');
		const { recordedTake } = await import('../audio/recording');
		studio.edit('record', (p) => {
			// two seconds into the sound begins the verse, at beat 16
			const round = { start: 16, length: 16, from: 2 };
			const take = () => recordedTake({ latency: 0 } as never, round, asset.id);
			return placeRecording(p, [round], asset, take).project;
		});
		const [recorded] = studio.project.tracks[0].clips[0].takes;
		const job = studio.queue.makeStem(
			null,
			{ first: 1, last: 1 },
			{
				stem: 'lead',
				takes: 1,
				notes: { from: 'take', takeId: recorded.id }
			}
		)!;
		await idle(tab);
		expect([job.status, job.error, ranges[0]]).toEqual(['done', null, 'normal']);
		const { notes } = modules.edits.findTake(studio.project, recorded.id)!.take;
		// heard half a second before the clip on: at beats 0, 2 and 4 of it, as beats of its sound
		expect(notes.map((n) => n.start - 2 / 0.6)).toEqual(
			[0, 2, 4].map((b) => expect.closeTo(b, 6) as number)
		);
		expect(tools.music[0].request.abc).toContain('V: Ins');
		expect(kinds(studio.project)).toEqual(['lead', 'recording']);
		expect(studio.edits.useAsTune(recorded.id)).toBe(true);
		expect(studio.project.sections[1].melody.map((n) => n.start)).toEqual([0, 2, 4]);
	});
});

describe('what is measured', () => {
	it('is told with the job, and by its sound', async () => {
		const tab = await studioTab(new TestStorage(), {
			analysis: {
				tempo: () => Promise.resolve({ tempo: 80, firstBeat: 0.4, confidence: 0.8, others: [160] }),
				key: () =>
					Promise.resolve({
						key: 'Am',
						confidence: 0.4,
						ranking: ['Am', 'C', 'F', 'G'].map((key, i) => ({ key, score: 1 - i / 10 }))
					})
			}
		});
		const { studio, modules } = tab;
		studio.edits.setTempo(100);
		const asset = await modules.assets.writeSound(new Float32Array(48000 * 6), 1);
		const { placeSound } = await import('./placing');
		studio.edit('import', (p) => placeSound(p, asset, { at: 16, name: 'Loop' }).project);
		const take = studio.project.tracks[0].clips[0].takes[0];
		const job = studio.queue.measure(take.id)!;
		await idle(tab);
		expect(job.measured).toMatchObject({
			tempo: 80,
			keys: [{ key: 'Am' }, { key: 'C' }, { key: 'F' }]
		});
		expect(studio.queue.measured[asset.id]).toBe(job.measured);
	});
});
