import { describe, expect, it, vi } from 'vitest';
import { asset, clip, project, section, take, tone, track } from '../../audio/test-project';
import { CancelledError } from '../../../yue2/cancelled';
import { SoundMissingError } from '../../store/errors';
import { Exporter, type ExporterTools } from './exporter.svelte';
import { fileKey, whatGoes } from './going';

const [a, b] = [asset(tone(8, 100)), asset(tone(8, 200))];
const sections = [section(2), section(2)];
const p = project(
	[
		track([clip(0, 16, take(a.id))], { name: '', kind: 'bass' }),
		track([clip(0, 8, take(b.id))], { name: 'Keys' }),
		track([clip(0, 16, take(a.id))], { name: 'Quiet', mute: true })
	],
	[a, b],
	{ name: 'My song', sections }
);
const all = { first: 0, last: 1 };
const second = { first: 1, last: 1 };

const limiter = { reduction: 0, seconds: 0, peak: 0.5 };
const facts = { seconds: 8, peaks: { frames: 0, levels: [] }, peak: 0.5, loudness: -14 };
const blob = (text: string) => new Blob([text]);

function rig(o: Partial<ExporterTools> = {}) {
	const saved: [string, string][] = [];
	const mix = vi.fn<ExporterTools['mix']>((_p, _s, { onProgress }) => {
		onProgress?.(0.5);
		return Promise.resolve({ file: blob('mix'), seconds: 8, limiter });
	});
	const stems = vi.fn<ExporterTools['stems']>((q, _s, { tracks, mixName }) => {
		const heard = q.tracks.filter((t) => tracks!.includes(t.id));
		const names = [mixName!, ...heard.map((t) => t.name)].map((n) => `${n}.wav`);
		return Promise.resolve({ file: blob('zip'), names, limiter, lowered: 0 });
	});
	const onDone = vi.fn();
	const exporter = new Exporter({
		source: { read: () => [] },
		mix,
		stems,
		filesIn: () =>
			Promise.resolve(
				new Map(['Mix.wav', 'Bass.wav', 'Keys.wav'].map((name) => [name, blob(name)]))
			),
		measure: () => Promise.resolve(facts),
		pack: () =>
			Promise.resolve({
				size: 6,
				missing: [],
				stream: () => new Blob(['packed']).stream(),
				blob: () => Promise.resolve(blob('packed'))
			}),
		save: (file, name) => void file.text().then((text) => saved.push([name, text])),
		onDone,
		...o
	});
	return { exporter, mix, stems, onDone, saved };
}

describe('Exporter', () => {
	it('makes the mix, keeps it to listen to, and saves it when told', async () => {
		const { exporter, mix, onDone, saved } = rig();
		const work = exporter.make(p, all, 'mix', 'wav24');
		expect(exporter.work).toMatchObject({ kind: 'mix' });
		await work;
		expect(exporter.work).toBeNull();
		expect(exporter.made).toMatchObject({
			kind: 'mix',
			projectId: 'project',
			key: fileKey(whatGoes(p, all), 'mix', 'wav24'),
			sounds: [{ id: 'mix', facts }]
		});
		expect(mix.mock.calls[0][2]).toMatchObject({
			range: undefined,
			title: 'My song',
			format: 'wav24'
		});
		expect([onDone.mock.calls.length, saved]).toEqual([1, []]);
		exporter.saveMade(p, all);
		expect(exporter.saved).toBe('My song.wav');
		await vi.waitFor(() => expect(saved).toEqual([['My song.wav', 'mix']]));
	});

	it('makes stems of what is heard in the part alone, by the names the page has', async () => {
		const { exporter, stems } = rig();
		await exporter.make(p, all, 'stems', 'wav16');
		expect(exporter.made?.sounds.map((s) => [s.id, s.name, s.stem])).toEqual([
			['mix', 'Mix.wav', null],
			[p.tracks[0].id, 'Bass.wav', 'bass'],
			[p.tracks[1].id, 'Keys.wav', 'other']
		]);
		await exporter.make(p, second, 'stems', 'wav16');
		expect(stems.mock.calls[1][2]).toMatchObject({
			range: { from: 8, to: 16 },
			tracks: [p.tracks[0].id]
		});
		exporter.saveMade(p, second);
		expect(exporter.saved).toBe('My song, Verse 2, stems.zip');
	});

	it('stops at once, says nothing of it, and can begin again', async () => {
		let stopped = false;
		const { exporter, onDone } = rig({
			mix: (_p, _s, { signal }) =>
				new Promise((_, reject) =>
					signal!.addEventListener('abort', () => {
						stopped = true;
						reject(new CancelledError());
					})
				)
		});
		const work = exporter.make(p, all, 'mix', 'wav24');
		// a second one meanwhile is not begun
		await exporter.make(p, second, 'mix', 'mp3');
		exporter.cancel();
		await work;
		expect([stopped, exporter.work, exporter.made, exporter.problem]).toEqual([
			true,
			null,
			null,
			null
		]);
		expect(onDone).not.toHaveBeenCalled();
	});

	it('leaves out a sound that is gone once it has found out', async () => {
		const tried: number[] = [];
		const { exporter, onDone } = rig({
			mix: (q) => {
				tried.push(q.assets.length);
				return q.assets.some((x) => x.id === b.id)
					? Promise.reject(new SoundMissingError(b.id))
					: Promise.resolve({ file: blob('mix'), seconds: 8, limiter });
			}
		});
		await exporter.make(p, all, 'mix', 'wav24');
		expect([exporter.problem?.code, exporter.made, exporter.lost]).toEqual([
			'sound-missing',
			null,
			[b.id]
		]);
		expect(onDone).toHaveBeenCalledWith(null);
		await exporter.make(p, all, 'mix', 'wav24');
		expect([exporter.problem, exporter.made?.kind, tried]).toEqual([null, 'mix', [2, 1]]);
	});

	it('keeps a file the browser can’t read back: it can be saved', async () => {
		const { exporter } = rig({ measure: () => Promise.reject(new Error('no decoder')) });
		await exporter.make(p, all, 'mix', 'mp3');
		expect([exporter.problem, exporter.made?.sounds[0].facts]).toEqual([null, null]);
	});

	it('packs the project piece by piece and saves it at once', async () => {
		const { exporter, saved } = rig();
		await exporter.saveProject(p);
		await vi.waitFor(() => expect(saved).toEqual([['My song.yue2', 'packed']]));
		expect(exporter.made).toBeNull();
	});

	it('writes lyrics and notes of the part under the names of its sections', async () => {
		const { exporter, saved } = rig();
		const q = { ...p, sections: [sections[0], { ...sections[1], lyrics: 'La la' }] };
		exporter.saveLyrics(q, second, 'sections');
		await exporter.saveMidi(q, second);
		await vi.waitFor(() => expect(saved).toHaveLength(2));
		expect(saved[0]).toEqual(['My song, Verse 2, lyrics.txt', 'My song\n\n[Verse 2]\nLa la\n']);
		expect(saved[1][0]).toBe('My song, Verse 2.mid');
		expect(saved[1][1]).toContain('Verse 2');
	});
});
