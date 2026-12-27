import { describe, expect, it } from 'vitest';
import { MODELS } from '../../../yue2/models';
import { asset, clip, project, take, tone, track } from '../../audio/test-project';
import { make } from '../../make/run';
import { checkSolo, soloJobs } from '../../make/solo';
import { placeMade } from '../../make/takes';
import { SELECTION, testSection, testSong, testTools } from '../../make/test-tools';
import type { Project, Song, TakeOrigin } from '../../model';
import { SPLITTERS } from '../../separation/catalog';
import { parseProject } from '../../store/parse';
import { whatGoes } from './going';
import { forbidsCommerce, originsOf } from './origins';

const a = asset(tone(4, 100));
const from = (origin: TakeOrigin) => take(a.id, 0, { origin });
const song = {
	id: 'song',
	assetId: a.id,
	selection: { model: 'ftw-4.6b' },
	sections: []
} as unknown as Song;
const split = { type: 'split', songId: 'song' } as const;
const solo = { type: 'solo', songId: 'song' } as const;
const recording = { type: 'recording', latency: 0 } as const;

const originsFor = (...tracks: ReturnType<typeof track>[]) => {
	const p = project(tracks, [a], { songs: [song] });
	const { ai, own, ...rest } = originsOf(p, whatGoes(p, { first: 0, last: -1 }).takeIds);
	return { ai: ai.map((t) => t.name), own: own.map((t) => t.name), ...rest };
};

describe('where the sound comes from', () => {
	it('tells what a model made from what the person brought', () => {
		const drums = track([clip(0, 4, from(split))], { name: 'Drums' });
		const voice = track([clip(0, 2, from(recording)), clip(2, 2, from(solo))], { name: 'Voice' });
		const file = track([clip(0, 4, from({ type: 'import', name: 'x.wav' }))], { name: 'File' });
		expect(originsFor(drums, voice, file)).toEqual({
			ai: ['Drums', 'Voice'],
			own: ['Voice', 'File'],
			nonCommercial: true,
			split: true
		});
		expect(originsFor(voice)).toMatchObject({ nonCommercial: true, split: false });
		expect(originsFor(file)).toEqual({ ai: [], own: ['File'], nonCommercial: false, split: false });
	});

	it('names the splitter where it has cleaned a part made alone', async () => {
		const tools = testTools();
		const p = testSong([testSection('verse', 2)]);
		const run = { first: 0, last: 0 };
		const jobs = soloJobs(p, SELECTION, { run, kind: 'bass', style: 'bass', takes: 1 });
		const made = await make(tools, jobs[0]);
		const plain = placeMade(p, made);
		const cleaned = placeMade(plain, await checkSolo(tools, made, { clean: true }));
		const splits = (q: Project) => originsOf(q, whatGoes(q, run).takeIds).split;
		expect([plain, cleaned].map(splits)).toEqual([false, true]);
		// it is in the take, and there when the project is read again, with the song or without
		const stored: unknown = JSON.parse(JSON.stringify(cleaned));
		const read = parseProject(stored)!;
		expect(read.problems).toEqual([]);
		expect(read.project).toEqual(cleaned);
		expect(splits({ ...read.project, songs: [] })).toBe(true);
		// a project from before takes said so: they play another sound than their song
		const old = (q: Project): Project => {
			const { origin, ...rest } = q.tracks[0].clips[0].takes[0];
			const { type, songId } = origin as TakeOrigin & { type: 'solo' };
			const clips = [{ ...q.tracks[0].clips[0], takes: [{ ...rest, origin: { type, songId } }] }];
			return { ...q, tracks: [{ ...q.tracks[0], clips }] };
		};
		expect([plain, cleaned].map(old).map(splits)).toEqual([false, true]);
	});

	it('goes by what is heard: not by other takes, nor by what is muted', () => {
		const c = clip(0, 4, from(recording));
		const other = track([{ ...c, takes: [...c.takes, from(split)] }], { name: 'Voice' });
		const muted = track([clip(0, 4, from(split))], { name: 'Drums', mute: true });
		expect(originsFor(other, muted)).toMatchObject({ ai: [], own: ['Voice'] });
	});

	it('is careful when the song that would tell is gone', () => {
		const old = track([clip(0, 4, from({ type: 'solo', songId: 'gone' }))]);
		expect(originsFor(old).nonCommercial).toBe(true);
	});

	it('says of the licences there are now what the note says of them', () => {
		// "non-commercial use only", of every model; "no clear licence", of every splitter
		expect(Object.values(MODELS).every((m) => forbidsCommerce(m.license))).toBe(true);
		for (const s of Object.values(SPLITTERS)) expect(s.license).toMatch(/not clear|none stated/);
		expect(forbidsCommerce('CC BY 4.0')).toBe(false);
		expect(forbidsCommerce('INCLUSIVE')).toBe(false);
	});
});
