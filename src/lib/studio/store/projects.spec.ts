import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newId, PROJECT_VERSION, type Project } from '../model';
import { noise, testProject } from './test-project';
import { TestStorage } from './test-storage';
import { tab, type Tab } from './test-tab';

let storage: TestStorage;
let t: Tab;
beforeEach(async () => {
	storage = new TestStorage();
	t = await tab(storage);
});
afterEach(() => vi.unstubAllGlobals());

/** A project of that name, stored. */
async function stored(name = 'one', tabOf = t): Promise<Project> {
	const p = testProject([], { name });
	await tabOf.projects.createProject(p);
	return p;
}

describe('projects', () => {
	it('come back as they were saved, after a reload', async () => {
		const p = testProject([await t.assets.writeSound(noise(10), 1)]);
		await t.projects.createProject(p);
		const open = (await t.projects.openProject(p.id))!;
		expect(open.project).toEqual(p);
		const next = { ...p, tempo: 120 };
		const modifiedAt = await open.save(next);
		expect(modifiedAt).toBeGreaterThan(p.modifiedAt);
		await open.close();
		const again = (await (await tab(storage)).projects.openProject(p.id))!;
		expect(again.project).toEqual({ ...next, modifiedAt });
		expect(again.problems).toEqual([]);
		expect(again.access).toBe('write');
	});

	it('are listed with the one changed last first, without being read', async () => {
		const sound = await t.assets.writeSound(noise(10), 1);
		const unused = { ...sound, id: newId(), bytes: 999 };
		const old = testProject([sound], { name: 'old', modifiedAt: 1 });
		old.assets = [sound, unused];
		await t.projects.createProject(old);
		await t.projects.createProject(testProject([], { name: 'new', modifiedAt: 2 }));
		storage.rows('projects').clear();
		const list = await t.projects.listProjects();
		expect(list.map((p) => p.name)).toEqual(['new', 'old']);
		expect(list[1]).toEqual({
			id: old.id,
			name: 'old',
			createdAt: old.createdAt,
			modifiedAt: 1,
			bars: 6,
			tracks: 2,
			bytes: sound.bytes
		});
	});

	it('leave the old page’s database alone', async () => {
		await stored();
		expect(storage.databaseNames).toEqual(['yue2-studio']);
	});

	it('that aren’t there are null, and an id is not taken twice', async () => {
		expect(await t.projects.openProject(newId())).toBeNull();
		const p = await stored();
		await expect(t.projects.createProject({ ...p, name: 'other' })).rejects.toThrow();
		expect((await t.projects.listProjects()).map((s) => s.name)).toEqual(['one']);
	});

	it('are saved whole or not at all, and can be saved again after a failure', async () => {
		const p = await stored();
		const open = (await t.projects.openProject(p.id))!;
		storage.database.limit = -1;
		await expect(open.save({ ...p, name: 'two' })).rejects.toMatchObject({
			name: 'StorageFullError'
		});
		storage.database.limit = Infinity;
		expect((await t.projects.listProjects())[0].name).toBe('one');
		expect(storage.rows('projects').get(p.id)?.name).toBe('one');
		expect(open.access).toBe('write');
		await open.save({ ...p, name: 'three' });
		expect(storage.rows('projects').get(p.id)?.name).toBe('three');
	});

	it('are saved on a full disk while there are stretched sounds to clear', async () => {
		storage.ahead = -3_600_000;
		const { id } = await t.assets.writeSound(noise(100), 1);
		await t.assets.fittedSound(id, 1.01, (planar) => Promise.resolve(planar));
		const p = await stored();
		const later = await tab(storage);
		const open = (await later.projects.openProject(p.id))!;
		storage.database.failCommit = 'QuotaExceededError';
		await open.save({ ...p, name: 'two' });
		expect(storage.rows('projects').get(p.id)?.name).toBe('two');
		expect((await later.assets.storeSizes()).fitted).toBe(0);
	});

	it('are saved in the order asked, all before they are closed', async () => {
		const p = await stored();
		const open = (await t.projects.openProject(p.id))!;
		void open.save({ ...p, name: 'a' });
		void open.save({ ...p, name: 'b' });
		await open.close();
		expect(storage.rows('projects').get(p.id)?.name).toBe('b');
		expect(storage.rows('summaries').get(p.id)?.revision).toBe(3);
		await expect(open.save(p)).rejects.toMatchObject({ reason: 'closed' });
	});

	it('are read as far as they can be, with the sounds found that the list lost', async () => {
		const sound = await t.assets.writeSound(noise(10), 1);
		const p = testProject([sound]);
		await t.projects.createProject(p);
		const raw = storage.rows('projects').get(p.id)!;
		raw.assets = null;
		raw.tempo = 'x';
		const open = (await t.projects.openProject(p.id))!;
		expect(open.project).toEqual({ ...p, tempo: 100 });
		expect(open.problems).toEqual(['tempo', 'assets']);
		const lost = p.tracks[0].clips[0].takes.map((take) => take.assetId);
		expect(open.missing.sort()).toEqual(lost.sort());
	});

	it('say which sounds are damaged, and take what a sound is from its file', async () => {
		const sounds = [];
		for (let i = 0; i < 3; i++) sounds.push(await t.assets.writeSound(noise(100, i), 1));
		const p = testProject(sounds);
		await t.projects.createProject({
			...p,
			assets: p.assets.map((a, i) => (i === 2 ? { ...a, frames: 5, scale: 9 } : a))
		});
		const path = `/studio/${sounds[1].id}.wav`;
		const file = storage.files.get(path)!;
		storage.files.set(path, { ...file, data: file.data.slice(0, 200) });
		const open = (await (await tab(storage)).projects.openProject(p.id))!;
		expect(open.missing).toEqual([sounds[1].id]);
		expect(open.project.assets).toEqual(sounds);
	});

	it('with many songs and no sounds open without a look for each', async () => {
		const p = testProject();
		const [song] = p.songs;
		p.songs = Array.from({ length: 500 }, () => ({ ...song, id: newId(), assetId: newId() }));
		await t.projects.createProject(p);
		const openFile = vi.spyOn(t.files, 'openFile');
		const open = (await t.projects.openProject(p.id))!;
		expect(open.missing).toHaveLength(502);
		expect(openFile).not.toHaveBeenCalled();
	});

	it('of a later version can only be looked at', async () => {
		const p = await stored();
		storage.rows('projects').get(p.id)!.version = PROJECT_VERSION + 1;
		const open = (await t.projects.openProject(p.id))!;
		expect(open.access).toBe('newer');
		expect(open.project.name).toBe('one');
		await expect(open.save(p)).rejects.toMatchObject({ reason: 'newer' });
	});
});

describe('a project in two tabs', () => {
	it('is written by the first, and by the second once that is closed', async () => {
		const p = await stored();
		const first = (await t.projects.openProject(p.id))!;
		const other = await tab(storage);
		const second = (await other.projects.openProject(p.id))!;
		expect([first.access, second.access]).toEqual(['write', 'busy']);
		expect(second.project).toEqual(p);
		await expect(second.save({ ...p, name: 'no' })).rejects.toMatchObject({ reason: 'busy' });
		await first.save({ ...p, name: 'yes' });
		await first.close();
		const third = (await other.projects.openProject(p.id))!;
		expect([third.access, third.project.name]).toEqual(['write', 'yes']);
	});

	it('can be taken over, which the first is told', async () => {
		const p = await stored();
		const onLost = vi.fn();
		const first = (await t.projects.openProject(p.id, { onLost }))!;
		const other = await tab(storage);
		const second = (await other.projects.openProject(p.id, { takeOver: true }))!;
		expect(second.access).toBe('write');
		expect(first.access).toBe('lost');
		expect(onLost).toHaveBeenCalledTimes(1);
		await expect(first.save({ ...p, name: 'late' })).rejects.toMatchObject({ reason: 'lost' });
		await second.save({ ...p, name: 'mine' });
		expect(storage.rows('projects').get(p.id)?.name).toBe('mine');
	});

	it('is not overwritten where the browser has no locks either', async () => {
		const p = await stored();
		Object.assign(storage.navigator, { locks: undefined });
		const onLost = vi.fn();
		const first = (await t.projects.openProject(p.id, { onLost }))!;
		const second = (await (await tab(storage)).projects.openProject(p.id))!;
		expect([first.access, second.access]).toEqual(['write', 'write']);
		await second.save({ ...p, name: 'second' });
		await expect(first.save({ ...p, name: 'first' })).rejects.toMatchObject({ reason: 'lost' });
		expect(first.access).toBe('lost');
		expect(onLost).toHaveBeenCalledTimes(1);
		expect(storage.rows('projects').get(p.id)?.name).toBe('second');
	});

	it('taken over ends the first one’s writing at once, before it hears of it', async () => {
		const p = await stored();
		Object.assign(storage.navigator, { locks: undefined });
		const first = (await t.projects.openProject(p.id))!;
		const other = await tab(storage);
		const second = (await other.projects.openProject(p.id, { takeOver: true }))!;
		await expect(first.save({ ...p, name: 'late' })).rejects.toMatchObject({ reason: 'lost' });
		await second.save({ ...p, name: 'mine' });
		expect(storage.rows('projects').get(p.id)?.name).toBe('mine');
	});

	it('waits a moment for a tab that is just going away', async () => {
		const p = await stored();
		const first = (await t.projects.openProject(p.id))!;
		const second = (await tab(storage)).projects.openProject(p.id);
		setTimeout(() => void first.close(), 50);
		expect((await second)?.access).toBe('write');
	});

	it('opened twice in one tab belongs to the last', async () => {
		const p = await stored();
		const first = (await t.projects.openProject(p.id))!;
		const second = (await t.projects.openProject(p.id))!;
		expect([first.access, second.access]).toEqual(['closed', 'write']);
	});

	it('opened twice at once in one tab belongs to the last too', async () => {
		const p = await stored();
		const open = () => t.projects.openProject(p.id);
		const all = await Promise.all([open(), open(), open()]);
		expect(all.map((o) => o?.access)).toEqual(['closed', 'closed', 'write']);
		await all[2]!.save({ ...p, name: 'mine' });
		await all[2]!.close();
		// Nothing of the others holds on to it
		await t.projects.deleteProject(p.id);
		expect(await Promise.all([open(), open()])).toEqual([null, null]);
	});

	it('can be opened after a call for it failed', async () => {
		const p = await stored();
		const raw = storage.rows('projects').get(p.id)!;
		storage.rows('projects').set(p.id, { id: p.id });
		const failing = t.projects.openProject(p.id);
		const next = t.projects.openProject(p.id);
		await expect(failing).rejects.toThrow('Nothing of this project');
		storage.rows('projects').set(p.id, raw);
		expect((await next)?.access).toBe('write');
	});

	it('opened again while the call before is still at it waits for that one', async () => {
		const p = await stored();
		const first = t.projects.openProject(p.id);
		const second = t.projects.openProject(p.id);
		await first;
		const third = t.projects.openProject(p.id);
		const all = await Promise.all([first, second, third]);
		expect(all.map((o) => o?.access)).toEqual(['closed', 'closed', 'write']);
	});
});

describe('copying and deleting', () => {
	it('copies with the sounds shared, open or not', async () => {
		const p = await stored();
		await t.projects.openProject(p.id);
		const id = await t.projects.duplicateProject(p.id, 'copy');
		const copy = (await t.projects.openProject(id))!;
		const { createdAt, modifiedAt } = copy.project;
		expect(copy.project).toEqual({ ...p, id, name: 'copy', createdAt, modifiedAt });
		expect(createdAt).toBeGreaterThan(p.createdAt);
		await copy.save({ ...copy.project, tempo: 60 });
		expect(storage.rows('projects').get(p.id)?.tempo).toBe(98.5);
		expect(await t.projects.listProjects()).toHaveLength(2);
	});

	it('does not touch a project that is open, in this tab or another', async () => {
		const p = await stored();
		const open = (await t.projects.openProject(p.id))!;
		const other = await tab(storage);
		for (const { projects } of [t, other]) {
			await expect(projects.deleteProject(p.id)).rejects.toMatchObject({ reason: 'busy' });
		}
		await open.close();
		await other.projects.deleteProject(p.id);
		expect(await t.projects.listProjects()).toEqual([]);
		expect(await t.projects.openProject(p.id)).toBeNull();
	});

	it('can do one after the other, as soon as the one before is done', async () => {
		const p = await stored();
		const open = (await t.projects.openProject(p.id))!;
		void open.close();
		await open.close();
		storage.rows('projects').get(p.id)!.version = PROJECT_VERSION + 1;
		expect((await t.projects.openProject(p.id))!.access).toBe('newer');
		await t.projects.deleteProject(p.id);
		expect(await t.projects.openProject(p.id)).toBeNull();
		await t.projects.createProject(p);
		await t.projects.deleteProject(p.id);
		expect(await t.projects.listProjects()).toEqual([]);
	});

	it('does not bring a deleted project back with a late save', async () => {
		const p = await stored();
		const open = (await t.projects.openProject(p.id))!;
		storage.rows('projects').clear();
		storage.rows('summaries').clear();
		await expect(open.save(p)).rejects.toMatchObject({ reason: 'gone' });
		expect(storage.rows('projects').size).toBe(0);
	});
});
