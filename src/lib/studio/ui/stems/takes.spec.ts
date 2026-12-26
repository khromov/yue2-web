import { describe, expect, it } from 'vitest';
import { bandJobs } from '../../make/band';
import { soloJobs } from '../../make/solo';
import { makeAll, makeSolos } from '../../make/test-make';
import { activeTake, chooseTake, placeMade } from '../../make/takes';
import { SELECTION, testSection, testSong, testTools } from '../../make/test-tools';
import type { Project } from '../../model';
import { bandTakes, heardInstead, stemTakes, takeBeside, takeEverywhere } from './takes';

/** Two sections, made twice by the band: the first song plays. */
async function made(): Promise<Project> {
	const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
	const songs = await makeAll(testTools(), bandJobs(p, SELECTION, { takes: 2 }));
	return songs.reduce((q, m) => placeMade(q, m), p);
}

const at = (p: Project, track = 0, section = 0) => {
	const t = p.tracks[track];
	const clip = t.clips.find((c) => c.sectionId === p.sections[section].id)!;
	return { track: t, clip, take: clip.takes[0] };
};
describe('the songs a section can choose among', () => {
	const verse = { first: 0, last: 0 };

	it('are those with music for it, and the one that plays', async () => {
		const p = await made();
		const found = bandTakes(p, verse);
		expect(found.songs).toEqual(p.songs);
		expect(found.playing).toBe(p.songs[0].id);
		expect(found.mixed).toBe(false);
		expect(found.parts.size).toBe(0);
	});

	it('are named by what they are for, where that is not all of it', async () => {
		const p = await made();
		const [verseId, chorusId] = p.sections.map((s) => s.id);
		const again = p.songs[1].id;
		// the second song has nothing for the verse
		const tracks = p.tracks.map((t) => ({
			...t,
			clips: t.clips.map((c) =>
				c.sectionId === verseId ? { ...c, takes: c.takes.slice(0, 1) } : c
			)
		}));
		const all = { first: 0, last: 1 };
		expect([...bandTakes({ ...p, tracks }, all).parts]).toEqual([[again, [chorusId]]]);
		expect(bandTakes({ ...p, tracks }, { first: 1, last: 1 }).parts.size).toBe(0);
	});

	it('are mixed when one stem was taken from another', async () => {
		const p = await made();
		const { clip } = at(p);
		const mixed = chooseTake(p, clip.id, clip.takes[1].id);
		expect(bandTakes(mixed, verse)).toMatchObject({ playing: null, mixed: true });
		expect(bandTakes(mixed, { first: 1, last: 1 }).playing).toBe(p.songs[0].id);
	});

	it('are none before anything is made', () => {
		const p = testSong([testSection('verse', 2)]);
		expect(bandTakes(p, verse)).toEqual({
			songs: [],
			parts: new Map(),
			playing: null,
			mixed: false
		});
	});
});

describe('the takes of a stem in several sections', () => {
	/** The band twice, and the first track's instrument alone, twice as well. */
	async function withSolos() {
		const p = await made();
		const { id, kind } = p.tracks[1];
		const run = { first: 0, last: 1 };
		const jobs = soloJobs(p, SELECTION, { run, kind, trackId: id, style: '', takes: 2 });
		const songs = await makeSolos(testTools(), jobs);
		const q = songs.reduce((r, m) => placeMade(r, m), p);
		return { p: q, track: q.tracks[1], ids: q.sections.map((s) => s.id), solos: songs };
	}

	it('are one for each song, of the band or alone, with its take on every clip', async () => {
		const { p, track, ids } = await withSolos();
		const { list, clips, mixed } = stemTakes(p, track, ids);
		expect(list.map((x) => [x.alone, x.picks.length, x.plays])).toEqual([
			[false, 2, true],
			[false, 2, false],
			[true, 2, false],
			[true, 2, false]
		]);
		expect([clips, mixed]).toEqual([2, false]);
		// a pick is a take of the clip it is for
		for (const { clipId, takeId } of list.flatMap((x) => x.picks)) {
			const clip = track.clips.find((c) => c.id === clipId)!;
			expect(clip.takes.some((t) => t.id === takeId)).toBe(true);
		}
	});

	it('are mixed when sections use different ones, and one can be used everywhere', async () => {
		const { p, ids } = await withSolos();
		const [clip] = p.tracks[1].clips;
		const alone = clip.takes[2].id;
		const q = chooseTake(p, clip.id, alone);
		const takes = stemTakes(q, q.tracks[1], ids);
		expect(takes.mixed).toBe(true);
		expect(takes.list.some((x) => x.plays)).toBe(false);
		const every = takeEverywhere(takes, alone)!;
		const all = every.picks.reduce((r, x) => chooseTake(r, x.clipId, x.takeId), q);
		expect(stemTakes(all, all.tracks[1], ids).list[2].plays).toBe(true);
	});

	it('leave out what is there for one section only', async () => {
		const { p, ids } = await withSolos();
		const { kind, id } = p.tracks[1];
		const run = { first: 0, last: 0 };
		const jobs = soloJobs(p, SELECTION, { run, kind, trackId: id, style: '', takes: 1 });
		const q = (await makeSolos(testTools(), jobs)).reduce((r, m) => placeMade(r, m), p);
		expect(stemTakes(q, q.tracks[1], ids).list).toHaveLength(4);
		expect(stemTakes(q, q.tracks[1], ids.slice(0, 1)).list).toHaveLength(5);
	});

	it('show on the clips while they are only listened to', async () => {
		const { p, track, ids, solos } = await withSolos();
		const songId = solos[1].song.id;
		const heard = heardInstead(p, { type: 'song', songId, sectionIds: ids });
		expect(heard).toEqual(stemTakes(p, track, ids).list[3].picks);
		expect(heardInstead(p, { type: 'song', songId, sectionIds: [ids[1]] })).toEqual([heard[1]]);
		const used = heard.reduce((r, x) => chooseTake(r, x.clipId, x.takeId), p);
		expect(heardInstead(used, { type: 'song', songId })).toEqual([]);
		expect(heardInstead(p, { type: 'take', ...heard[0], alone: true })).toEqual([heard[0]]);
		expect(heardInstead(p, null)).toEqual([]);
	});

	it('are those of all stems where the band is listened to', async () => {
		const p = await made();
		const heard = heardInstead(p, { type: 'song', songId: p.songs[1].id });
		const clips = p.tracks.flatMap((t) => t.clips);
		expect(heard).toHaveLength(clips.length);
		expect(heard.some((x) => clips.some((c) => activeTake(c)?.id === x.takeId))).toBe(false);
	});
});

describe('from take to take', () => {
	const takes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

	it('goes round', () => {
		expect(takeBeside(takes, 'a', 1)).toBe('b');
		expect(takeBeside(takes, 'c', 1)).toBe('a');
		expect(takeBeside(takes, 'a', -1)).toBe('c');
	});

	it('comes from silence to an end, and to nothing without takes', () => {
		expect(takeBeside(takes, null, 1)).toBe('a');
		expect(takeBeside(takes, null, -1)).toBe('c');
		expect(takeBeside([], null, 1)).toBeNull();
	});
});
