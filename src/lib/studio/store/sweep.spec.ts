import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asset, Project } from '../model';
import { historySteps, record, startHistory } from './history';
import { noise, testProject } from './test-project';
import { TestStorage } from './test-storage';
import { tab, type Tab } from './test-tab';

const HOUR = 3_600_000;

let storage: TestStorage;
let t: Tab;
beforeEach(async () => {
	storage = new TestStorage();
	storage.ahead = -HOUR; // what is written now is an hour old
	t = await tab(storage);
});
afterEach(() => vi.unstubAllGlobals());

const sound = (of = t) => of.assets.writeSound(noise(100), 1);
const none = () => [];
const there = async (assets: Asset[]) => {
	const missing = await t.assets.missingSounds(assets.map((a) => a.id));
	return assets.map((a) => !missing.includes(a.id));
};
const withoutTracks = (p: Project): Project => ({ ...p, tracks: [] });

describe('sweep', () => {
	it('deletes what no stored project plays, listed or not, and nothing else', async () => {
		const sounds = [await sound(), await sound(), await sound()];
		const [listed, stray] = [await sound(), await sound()];
		const p = testProject(sounds);
		p.assets = [...sounds, listed];
		await t.projects.createProject(p);
		await t.assets.writeLatents(p.songs[0].id, noise(192));
		await t.assets.writeLatents(stray.id, noise(64));
		storage.files.set('/studio/notes.txt', { data: new Blob(['mine']), modified: 0 });
		storage.files.set('/yue2-models/x.wav', { data: new Blob(['model']), modified: 0 });

		const done = await t.sweep.sweep(none);
		expect(done).toEqual({ deleted: 3, bytes: 2 * listed.bytes + 256, skipped: false });
		expect(await there([...sounds, listed, stray])).toEqual([true, true, true, false, false]);
		expect(await t.assets.readLatents(p.songs[0].id)).not.toBeNull();
		expect(storage.files.has('/studio/notes.txt')).toBe(true);
		expect(storage.files.has('/yue2-models/x.wav')).toBe(true);
	});

	it('can be asked for again as soon as it is done', async () => {
		await sound();
		expect(await t.sweep.sweep(none)).toMatchObject({ deleted: 1, skipped: false });
		expect(await t.sweep.sweep(none)).toMatchObject({ deleted: 0, skipped: false });
	});

	it('keeps what a step of the open project’s undo or redo still plays', async () => {
		const sounds = [await sound(), await sound(), await sound()];
		const p = testProject(sounds);
		await t.projects.createProject(p);
		const open = (await t.projects.openProject(p.id))!;
		const without = withoutTracks(p);
		const history = record(startHistory(p), without, { label: 'delete' });
		await open.save(without);
		await t.sweep.sweep(() => historySteps(history));
		expect(await there(sounds)).toEqual([true, true, true]);
		await t.sweep.sweep(() => [without]);
		expect(await there(sounds)).toEqual([true, false, false]);
	});

	it('leaves alone what was written in the last minutes', async () => {
		storage.ahead = -5 * 60_000;
		const recent = await sound();
		storage.ahead = 5 * 60_000; // a clock that was set back since
		const future = await sound();
		expect((await t.sweep.sweep(none)).deleted).toBe(0);
		expect(await there([recent, future])).toEqual([true, true]);
		expect((await t.sweep.sweep(none, { minAge: 60_000 })).deleted).toBe(1);
	});

	it('at once leaves what was written since this tab’s work under way began', async () => {
		storage.ahead = -60_000;
		const old = await sound();
		const began = Date.now() - 30_000;
		storage.ahead = 0;
		const made = await sound();
		const now = { minAge: 0, since: () => began };
		expect((await t.sweep.sweep(none, now)).deleted).toBe(1);
		expect(await there([old, made])).toEqual([false, true]);
		expect((await t.sweep.sweep(none, { minAge: 0 })).deleted).toBe(1);
	});

	it('does nothing when a project file came in from beginning to end while it was looking', async () => {
		const { listFiles } = t.files;
		const p = testProject();
		let done = async () => {};
		vi.spyOn(t.files, 'listFiles').mockImplementationOnce(async () => {
			const held = (await t.locks.holdLock(t.locks.IMPORT_LOCK, { mode: 'shared' }))!;
			p.assets = [await sound()];
			done = async () => {
				await t.projects.createProject(p);
				await held.release();
			};
			return listFiles();
		});
		// it is not among those that are read, and nobody holds a lock at the end
		vi.spyOn(t.projects, 'storedProjects').mockImplementationOnce(async function* () {
			await done();
			yield* [];
		});
		expect((await t.sweep.sweep(none, { minAge: 0 })).skipped).toBe(true);
		await done().catch(() => {});
	});

	it('does nothing while another tab only looks on: it may hold what no project has', async () => {
		const other = await tab(storage);
		const held = (await other.sweep.comeIn())!;
		await t.sweep.comeIn();
		const stray = await sound();
		expect((await t.sweep.sweep(none, { minAge: 0 })).skipped).toBe(true);
		await held.release();
		expect((await t.sweep.sweep(none, { minAge: 0 })).skipped).toBe(false);
		expect(await there([stray])).toEqual([false]);
	});

	it('does nothing while another tab may have undo steps of its own', async () => {
		const p = testProject();
		await t.projects.createProject(p);
		const stray = await sound();
		const other = await tab(storage);
		const open = (await other.projects.openProject(p.id))!;
		expect(await t.sweep.sweep(none)).toEqual({ deleted: 0, bytes: 0, skipped: true });
		expect(await there([stray])).toEqual([true]);
		// It is that tab's own project: it may
		expect((await other.sweep.sweep(none)).skipped).toBe(false);
		// Until this one takes it over: then that one can't know
		await t.projects.openProject(p.id, { takeOver: true });
		expect(open.access).toBe('lost');
		expect((await other.sweep.sweep(none)).skipped).toBe(true);
		expect((await t.sweep.sweep(none)).skipped).toBe(false);
	});

	it('does nothing when another tab began to edit while it was looking', async () => {
		const sounds = [await sound(), await sound()];
		const p = testProject(sounds);
		await t.projects.createProject(p);
		const other = await tab(storage);
		const { listFiles } = t.files;
		vi.spyOn(t.files, 'listFiles').mockImplementationOnce(async () => {
			const files = await listFiles();
			const open = (await other.projects.openProject(p.id))!;
			await open.save(withoutTracks(p));
			return files;
		});
		expect((await t.sweep.sweep(none)).skipped).toBe(true);
		expect(await there(sounds)).toEqual([true, true]);
	});

	it('does nothing while a project file comes in, or where nobody can tell', async () => {
		const held = (await t.locks.holdLock(t.locks.IMPORT_LOCK, { mode: 'shared' }))!;
		expect((await t.sweep.sweep(none)).skipped).toBe(true);
		await held.release();
		Object.assign(storage.navigator, { locks: undefined });
		expect((await t.sweep.sweep(none)).skipped).toBe(true);
	});

	it('does nothing when a project file finished coming in while it was looking', async () => {
		const stray = await sound();
		const held = (await t.locks.holdLock(t.locks.IMPORT_LOCK, { mode: 'shared' }))!;
		const { listFiles } = t.files;
		vi.spyOn(t.files, 'listFiles').mockImplementationOnce(() => {
			void held.release();
			return listFiles();
		});
		expect((await t.sweep.sweep(none)).skipped).toBe(true);
		expect(await there([stray])).toEqual([true]);
	});

	it('keeps what a project says that this version can’t read', async () => {
		const [a, b] = [await sound(), await sound()];
		const p = testProject();
		await t.projects.createProject(p);
		const raw = storage.rows('projects').get(p.id)!;
		raw.version = 9;
		raw.samplers = [{ pads: { 1: { wave: a.id } } }];
		expect((await t.sweep.sweep(none)).deleted).toBe(1);
		expect(await there([a, b])).toEqual([true, false]);
	});

	it('deletes nothing when a project can’t be read from the database', async () => {
		const stray = await sound();
		await t.projects.createProject(testProject());
		const { transact } = t.db;
		const broken = vi.spyOn(t.db, 'transact').mockImplementation((stores, mode, body) => {
			if (stores.includes('projects')) return Promise.reject(new Error('broken'));
			return transact(stores, mode, body);
		});
		await expect(t.sweep.sweep(none)).rejects.toThrow('broken');
		broken.mockRestore();
		expect(await there([stray])).toEqual([true]);
	});

	const names = async () => (await t.files.listFiles()).map((f) => f.name);

	it('keeps a stretched version while a stored project plays it, not for the undo', async () => {
		const sounds = [await sound(), await sound()];
		const p = testProject(sounds);
		await t.projects.createProject(p);
		const stretch = (planar: Float32Array) => Promise.resolve(planar);
		const { rate } = p.tracks[0].clips[0].takes[0].fit!;
		const played = await t.assets.fittedSound(sounds[1].id, rate, stretch);
		const tried = await t.assets.fittedSound(sounds[1].id, 1.5, stretch);
		storage.ahead = 0;
		const recent = await t.assets.fittedSound(sounds[1].id, 1.6, stretch);
		const step = structuredClone(p);
		step.tracks[0].clips[0].takes[0].fit!.rate = 1.5;
		const done = await t.sweep.sweep(() => [step, p]);
		expect(done).toEqual({ deleted: 1, bytes: tried.bytes, skipped: false });
		expect(await names()).toContain(`${played.id}.wav`);
		expect(await names()).toContain(`${recent.id}.wav`);
		await t.projects.deleteProject(p.id);
		await t.sweep.sweep(none, { minAge: 0 });
		expect(await names()).toEqual([]);
	});

	it('deletes what a crash left of a file, even of one that is there', async () => {
		const sounds = [await sound(), await sound(), await sound()];
		const p = testProject(sounds);
		await t.projects.createProject(p);
		await storage.halfWritten(`${sounds[0].id}.wav`, 5000);
		await storage.halfWritten(`${sounds[0].id}.wav`, 600);
		await storage.halfWritten('0000.f32', 70);
		await storage.halfWritten('notes.txt', 1);
		expect(await t.sweep.sweep(none)).toEqual({ deleted: 4, bytes: 5670, skipped: false });
		const mine = ['notes.txt', 'notes.txt.crswap'];
		expect((await names()).sort()).toEqual([...sounds.map((s) => `${s.id}.wav`), ...mine].sort());
	});

	it('leaves a file that is being written, and goes on with the others', async () => {
		let finish!: () => void;
		const wait = new Promise<void>((done) => (finish = done));
		const writing = t.files.writeFile('0000.wav', async function* () {
			yield new Uint8Array(5);
			await wait;
		});
		await vi.waitFor(() => expect(storage.used()).toBe(5));
		const stray = await sound();
		expect((await t.sweep.sweep(none, { minAge: 0 })).deleted).toBe(1);
		expect(await there([stray])).toEqual([false]);
		finish();
		await writing;
		expect(await names()).toEqual(['0000.wav']);
	});
});
