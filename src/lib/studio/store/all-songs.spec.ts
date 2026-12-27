import { describe, expect, it, vi } from 'vitest';
import { emptyProject } from '../state/starter';
import { packAllSongs } from './all-songs';
import { noise, testProject } from './test-project';
import { TestStorage } from './test-storage';
import { tab } from './test-tab';
import { entryBytes, openZip } from './zip';

describe('every song in one file', () => {
	const pack = (missing: string[] = []) => {
		const text = 'a song';
		return Promise.resolve({
			size: text.length,
			missing,
			stream: () => new Blob([text]).stream(),
			blob: () => Promise.resolve(new Blob([text]))
		});
	};
	const named = (name: string) => ({ ...emptyProject(), name });

	it('has one for each, none over another, and says which are not whole', async () => {
		const done: number[] = [];
		const all = await packAllSongs(
			{ untitled: 'Untitled', onProgress: (n) => done.push(n) },
			{
				projects: async function* () {
					yield named('Rain');
					yield named('rain');
					yield 'rubbish';
					yield named('');
					yield named('AC/DC');
				},
				pack: (p) => pack(p.name === 'AC/DC' ? ['x'] : [])
			}
		);
		const zip = await openZip(all.blob);
		expect([...zip.keys()]).toEqual(['Rain.yue2', 'rain 2.yue2', 'Untitled.yue2', 'AC DC.yue2']);
		expect(all).toMatchObject({ songs: 4, damaged: ['', 'AC/DC'] });
		expect(done).toEqual([1, 2, 3, 4]);
	});

	it('takes the stored songs with their sounds, ready to be opened again', async () => {
		const t = await tab(new TestStorage());
		const { packAllSongs } = await import('./all-songs');
		const sound = await t.assets.writeSound(noise(600, 1), 2);
		await t.projects.createProject({ ...testProject([sound, sound, sound]), name: 'Rain' });
		const { blob, songs, damaged } = await packAllSongs({ untitled: 'Untitled' });
		expect([songs, damaged]).toEqual([1, []]);
		const inside = (await openZip(blob)).get('Rain.yue2')!;
		const file = new Blob([await entryBytes(inside, 1e6)]);
		const { project, missing } = await t.file.unpackProject(file);
		expect([project.name, missing]).toEqual(['Rain', []]);
		vi.unstubAllGlobals();
	});

	it('stops when asked to', async () => {
		const stop = new AbortController();
		const projects = async function* () {
			yield named('One');
			stop.abort();
			yield named('Two');
		};
		await expect(
			packAllSongs({ untitled: 'x', signal: stop.signal }, { projects, pack: () => pack() })
		).rejects.toThrow();
	});
});
