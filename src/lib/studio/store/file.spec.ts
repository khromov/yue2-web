import { makeZip } from 'client-zip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newId, type Project } from '../model';
import { noise, testProject } from './test-project';
import { TestStorage } from './test-storage';
import { tab, type Tab } from './test-tab';
import { entryBytes, openZip } from './zip';

let storage: TestStorage;
let t: Tab;
beforeEach(async () => {
	storage = new TestStorage();
	t = await tab(storage);
});
afterEach(() => vi.unstubAllGlobals());

/** A stored project with three sounds, its song's latents and a sound nothing plays. */
async function complete() {
	const sounds = [
		await t.assets.writeSound(noise(2 * 70_000, 1, 1.5), 2),
		await t.assets.writeSound(noise(300, 2), 1),
		await t.assets.writeSound(noise(200, 3), 1)
	];
	const p = testProject(sounds);
	p.assets = [...sounds, await t.assets.writeSound(noise(100, 4), 1)];
	await t.assets.writeLatents(p.songs[0].id, noise(3 * 64));
	const [first] = p.songs;
	p.songs.push({
		...first,
		id: newId(),
		parentId: first.id,
		latents: false,
		assetId: sounds[0].id
	});
	await t.projects.createProject(p);
	return p;
}

const jsonZip = (project: unknown, more: { name: string; input: string }[] = []) =>
	new Response(makeZip([{ name: 'project.json', input: JSON.stringify(project) }, ...more])).blob();

/** Every id of a project's songs and sounds. */
const ids = (p: Project) => [
	...p.assets.map((a) => a.id),
	...p.songs.flatMap((s) => [s.id, s.assetId]),
	...p.tracks.flatMap((x) => x.clips.flatMap((c) => c.takes.flatMap((k) => k.assetId ?? [])))
];

describe('packProject', () => {
	it('holds the project and what it plays, as large as it said', async () => {
		const p = await complete();
		const packed = await t.file.packProject(p);
		const file = await packed.blob();
		expect(file.size).toBe(packed.size);
		expect(file.type).toBe('application/zip');
		const zip = await openZip(file);
		const [song, vocals, take] = p.assets;
		expect([...zip.keys()].sort()).toEqual(
			[
				'project.json',
				`latents/${p.songs[0].id}.f32`,
				...[song, vocals, take].map((a) => `sounds/${a.id}.wav`)
			].sort()
		);
		const json = new TextDecoder().decode(await entryBytes(zip.get('project.json')!, 1e6));
		expect(JSON.parse(json)).toEqual({ ...p, assets: [song, vocals, take] });
	});

	it('says which sounds are not there any more, and packs the rest', async () => {
		const p = await complete();
		await t.assets.deleteSound(p.assets[1].id);
		await t.assets.deleteLatents(p.songs[0].id);
		const packed = await t.file.packProject(p);
		expect(packed.missing).toEqual([p.assets[1].id]);
		const { project, missing } = await t.file.unpackProject(await packed.blob());
		expect(project.songs[0].latents).toBe(false);
		expect(project.assets).toHaveLength(2);
		expect(missing).toEqual([project.tracks[0].clips[0].takes[0].assetId]);
	});
});

describe('packProject of a damaged sound', () => {
	it('leaves it out and says so', async () => {
		const p = await complete();
		const { id } = p.assets[1];
		const file = storage.files.get(`/studio/${id}.wav`)!;
		storage.files.set(`/studio/${id}.wav`, { ...file, data: file.data.slice(0, 200) });
		const packed = await (await tab(storage)).file.packProject(p);
		expect(packed.missing).toEqual([id]);
		const zip = await openZip(await packed.blob());
		const json = new TextDecoder().decode(await entryBytes(zip.get('project.json')!, 1e6));
		expect((JSON.parse(json) as Project).assets).toEqual([p.assets[0], p.assets[2]]);
		const { problems, missing } = await t.file.unpackProject(await packed.blob());
		expect(problems).toEqual([]);
		expect(missing).toHaveLength(1);
	});
});

describe('unpackProject', () => {
	it('brings a project to another browser, sounds and latents and all', async () => {
		const p = await complete();
		const file = await (await t.file.packProject(p)).blob();
		const there = await tab(new TestStorage());
		const progress: number[] = [];
		const { project, problems, missing } = await there.file.unpackProject(file, {
			onProgress: (done, total) => progress.push(done / total)
		});
		expect([problems, missing]).toEqual([[], []]);
		expect(progress[0]).toBe(0);
		expect(progress.at(-1)).toBe(1);
		const opened = (await there.projects.openProject(project.id))!;
		expect(opened.project).toEqual(project);

		// The same but for the ids, which still fit together
		const [take] = project.tracks[0].clips[0].takes;
		expect(take.origin).toEqual({ type: 'split', songId: project.songs[0].id });
		expect(take.assetId).toBe(project.assets[1].id);
		expect(project.songs[1].parentId).toBe(project.songs[0].id);
		expect({ ...project, id: p.id, assets: [], songs: [], tracks: [] }).toEqual({
			...p,
			assets: [],
			songs: [],
			tracks: []
		});
		expect(project.assets.map((a) => ({ ...a, id: '' }))).toEqual(
			p.assets.slice(0, 3).map((a) => ({ ...a, id: '' }))
		);
		const { planar } = await there.assets.readWholeSound(project.songs[0].assetId);
		const original = noise(2 * 70_000, 1, 1.5);
		expect(planar.every((x, i) => Math.abs(x - original[i]) < 2e-7)).toBe(true);
		expect(await there.assets.readLatents(project.songs[0].id)).toEqual(noise(3 * 64));
	});

	it('puts it next to the one it was made from, sharing nothing', async () => {
		const p = await complete();
		const file = await (await t.file.packProject(p)).blob();
		const { project } = await t.file.unpackProject(file);
		const shared = new Set(ids(p));
		expect(ids(project).filter((id) => shared.has(id))).toEqual([]);
		expect(await t.projects.listProjects()).toHaveLength(2);
		await t.assets.deleteSound(project.assets[0].id);
		expect(await t.assets.soundInfo(p.assets[0].id)).not.toBeNull();
	});

	it('leaves out a sound that is not what it says, and brings the rest', async () => {
		const p = await complete();
		const [song, vocals, take] = p.assets;
		const wav = async (id: string) => (await t.assets.soundBlob(id))!;
		const cut = (await wav(vocals.id)).slice(0, 400);
		const file = await new Response(
			makeZip([
				{ name: 'project.json', input: JSON.stringify(p) },
				{ name: `sounds/${song.id}.wav`, input: await wav(song.id) },
				{ name: `sounds/${vocals.id}.wav`, input: cut },
				{ name: `sounds/${take.id}.wav`, input: '<html>'.repeat(50) },
				{ name: `latents/${p.songs[0].id}.f32`, input: 'x'.repeat(256) }
			])
		).blob();
		const { project, problems, missing } = await t.file.unpackProject(file);
		expect(problems).toEqual([
			`latents/${p.songs[0].id}.f32`,
			`sounds/${vocals.id}.wav`,
			`sounds/${take.id}.wav`
		]);
		expect(project.assets.map((a) => a.frames)).toEqual([song.frames]);
		expect(project.songs[0].latents).toBe(false);
		expect(missing).toEqual(project.tracks[0].clips[0].takes.map((k) => k.assetId));
	});

	it('leaves out a sound with a byte changed on the way', async () => {
		const p = await complete();
		const bytes = new Uint8Array(await (await (await t.file.packProject(p)).blob()).arrayBuffer());
		const name = new TextEncoder().encode(`sounds/${p.assets[1].id}.wav`);
		const at = bytes.findIndex((_, i) => name.every((b, k) => bytes[i + k] === b));
		bytes[at + name.length + 200] ^= 1;
		const { project, problems } = await t.file.unpackProject(new Blob([bytes]));
		expect(problems).toEqual([`sounds/${p.assets[1].id}.wav`]);
		expect(project.assets.map((a) => a.frames)).toEqual([p.assets[0].frames, p.assets[2].frames]);
		expect(storage.files.size).toBe(5 + 3);
	});

	it('takes silence that a ZIP program packed small, but no small file that says it is huge', async () => {
		const p = testProject([await t.assets.writeSound(new Float32Array(2_000_000), 1)]);
		p.tracks = [];
		p.songs[0].latents = false;
		const [sound] = p.assets;
		const input = await (await t.assets.soundBlob(sound.id))!.arrayBuffer();
		const name = `sounds/${sound.id}.wav`;
		const file = await new Response(
			makeZip([
				{ name: 'project.json', input: JSON.stringify(p) },
				{ name, input, compress: true }
			])
		).blob();
		expect(file.size).toBeLessThan(sound.bytes / 200);
		const { project, problems } = await t.file.unpackProject(file);
		expect(problems).toEqual([]);
		expect(project.assets[0].frames).toBe(2_000_000);

		// The size in its table of contents, the last place with the name
		const bytes = new Uint8Array(await file.arrayBuffer());
		const at = new TextDecoder('latin1').decode(bytes).lastIndexOf(name);
		new DataView(bytes.buffer).setUint32(at - 46 + 24, 3e9, true);
		const before = storage.files.size;
		await expect(t.file.unpackProject(new Blob([bytes]))).rejects.toMatchObject({
			reason: 'too-big'
		});
		expect(storage.files.size).toBe(before);
	});

	it('says when a song’s latents are not in the file', async () => {
		const p = testProject([await t.assets.writeSound(noise(10), 1)]);
		p.tracks = [];
		const input = await (await t.assets.soundBlob(p.assets[0].id))!.arrayBuffer();
		const file = await new Response(
			makeZip([
				{ name: 'project.json', input: JSON.stringify(p) },
				{ name: `sounds/${p.assets[0].id}.wav`, input }
			])
		).blob();
		const { project, problems, missing } = await t.file.unpackProject(file);
		expect(project.songs[0].latents).toBe(false);
		expect(problems).toEqual([`latents/${p.songs[0].id}.f32`]);
		expect(missing).toEqual([]);
	});

	it('brings a project with an impossible date in, listed and packed like any other', async () => {
		const p = testProject([], { modifiedAt: 9e15, createdAt: 9e15 });
		const { project, problems } = await t.file.unpackProject(await jsonZip(p));
		expect(problems).toEqual(expect.arrayContaining(['createdAt', 'modifiedAt']));
		const [{ modifiedAt }] = await t.projects.listProjects();
		expect(new Intl.DateTimeFormat('en', { timeZone: 'UTC' }).format(modifiedAt)).toBe('1/1/2100');
		const packed = await t.file.packProject({ ...project, modifiedAt: 9e15 });
		expect((await packed.blob()).size).toBe(packed.size);
	});

	it('keeps the sweeps of other tabs away while it works', async () => {
		const file = await (await t.file.packProject(await complete())).blob();
		const other = await tab(storage);
		const swept: Promise<{ skipped: boolean }>[] = [];
		await t.file.unpackProject(file, {
			onProgress: (done) => done && swept.push(other.sweep.sweep(() => [], { minAge: 0 }))
		});
		expect((await swept[0]).skipped).toBe(true);
		await Promise.all(swept);
		expect((await other.sweep.sweep(() => [])).skipped).toBe(false);
	});

	it('believes the sound, not the project, about what the sound is', async () => {
		const p = await complete();
		const lie = { ...p, assets: p.assets.map((a) => ({ ...a, frames: 1e9, scale: 99 })) };
		const file = await (await t.file.packProject(lie)).blob();
		const { project } = await t.file.unpackProject(file);
		expect(project.assets[0]).toMatchObject({
			frames: p.assets[0].frames,
			scale: p.assets[0].scale
		});
	});

	it('leaves nothing behind when it is stopped, or there is no room', async () => {
		const p = await complete();
		const file = await (await t.file.packProject(p)).blob();
		const before = storage.files.size;
		const expectNothingNew = async () => {
			expect(storage.files.size).toBe(before);
			expect(await t.projects.listProjects()).toHaveLength(1);
			expect((await storage.locks.query()).held).toEqual([]);
		};

		// In the first sound, and once everything but the project is stored
		for (const enough of [0, 0.9999]) {
			const stop = new AbortController();
			const stopped = t.file.unpackProject(file, {
				signal: stop.signal,
				onProgress: (done, total) => done / total > enough && stop.abort(new Error('stopped'))
			});
			await expect(stopped).rejects.toThrow('stopped');
			await expectNothingNew();
		}

		storage.disk.limit = [...storage.files.values()].reduce((n, f) => n + f.data.size, 0) + 420_500;
		await expect(t.file.unpackProject(file)).rejects.toMatchObject({
			name: 'StorageFullError'
		});
		await expectNothingNew();
	});

	it('says why a file is no project', async () => {
		const p = testProject();
		const cases: [string, Blob][] = [
			['not-a-project', new Blob(['hello'])],
			['not-a-project', await new Response(makeZip([{ name: 'x', input: '1' }])).blob()],
			['not-a-project', await jsonZip([1, 2])],
			['damaged', await new Response(makeZip([{ name: 'project.json', input: '{' }])).blob()],
			['damaged', (await jsonZip(p)).slice(0, 300)],
			['newer', await jsonZip({ ...p, version: 99 })],
			['too-big', await jsonZip({ ...p, sections: Array.from({ length: 600_000 }, () => 0) })],
			['too-big', await jsonZip({ songs: Array.from({ length: 11_000 }, () => ({ tokens: [] })) })]
		];
		for (const [reason, file] of cases)
			await expect(t.file.unpackProject(file), reason).rejects.toMatchObject({ reason });
		expect(await t.projects.listProjects()).toEqual([]);
	});

	it('takes no names from the file for its own', async () => {
		const p = testProject();
		const evil = JSON.parse(JSON.stringify(p)) as Project;
		evil.songs[0].id = '__proto__';
		evil.songs[0].assetId = '../../yue2-models/x';
		const more = [{ name: 'sounds/__proto__.wav', input: 'x' }];
		const { project } = await t.file.unpackProject(await jsonZip(evil, more));
		expect(project.songs[0].id).toMatch(/^[0-9a-f-]{36}$/);
		expect(project.songs[0].assetId).toMatch(/^[0-9a-f-]{36}$/);
		expect(storage.files.size).toBe(0);
	});
});
