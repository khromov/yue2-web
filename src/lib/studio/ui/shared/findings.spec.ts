import { describe, expect, it } from 'vitest';
import { bandJobs } from '../../make/band';
import { setTempo } from '../../make/sections';
import { placeMade } from '../../make/takes';
import { makeAll } from '../../make/test-make';
import { SELECTION, testSection, testSong, testTools } from '../../make/test-tools';
import type { Clip, Outcome, Project, Take, Track } from '../../model';
import { findingsOf, findingText } from './findings';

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
/** The project with what was heard of the song a take is from. */
const as = (p: Project, take: Take, known: Partial<Outcome> & { rate?: number }): Project => {
	const { rate = 1, ...outcome } = known;
	const songId = 'songId' in take.origin ? take.origin.songId : '';
	return {
		...p,
		songs: p.songs.map((s) =>
			s.id === songId ? { ...s, fit: { ...s.fit, rate }, outcome: { ...s.outcome, ...outcome } } : s
		)
	};
};
const solo = (take: Take): Take => ({
	...take,
	origin: { type: 'solo', songId: 'songId' in take.origin ? take.origin.songId : '' }
});

describe('how a take came out', () => {
	it('has nothing to say of a stem of the band that is as it should be', async () => {
		const p = await made();
		const { track, clip, take } = at(p);
		expect(findingsOf(p, track, clip, take)).toEqual([]);
	});

	it.each([
		[{ share: 0.95 }, ['clean']],
		[{ share: 0.7 }, ['some-others']],
		[{ share: 0.3 }, ['many-others']],
		[{ share: 0.95, heard: 0.9 }, ['clean', 'its-notes']],
		[{ share: 0.95, heard: 0.2 }, ['other-notes', 'clean']],
		[{ share: 0.95, heard: 0.45 }, ['clean']],
		[{ rate: 1.018 }, ['drifts']],
		[{}, []]
	])('says of %o: %o', async (known, words) => {
		const p = await made();
		const { track, clip, take } = at(p);
		expect(findingsOf(as(p, take, known), track, clip, solo(take))).toEqual(words);
	});

	it('is unsure of the beat when nobody found it, unless its notes were heard there', async () => {
		const p = await made();
		const { track, clip, take } = at(p);
		const lost = { ...solo(take), fit: { ...take.fit!, confidence: 0.1 } };
		expect(findingsOf(p, track, clip, lost)).toEqual(['unsure']);
		expect(findingsOf(as(p, take, { heard: 0.9 }), track, clip, lost)).toEqual(['its-notes']);
	});

	it('tells a take that stops early and one that gets out of time', async () => {
		const p = await made();
		const { track, clip, take } = at(p, 0, 1);
		const late: Take = { ...take, from: take.from + 3 };
		expect(findingsOf(p, track, clip, late)).toEqual(['ends-early']);
		expect(findingsOf(as(p, take, { slip: -0.2 }), track, clip, take)).toEqual(['slips']);
		// a fiftieth of a second is nothing to speak of
		expect(findingsOf(as(p, take, { slip: 0.02 }), track, clip, take)).toEqual([]);
	});

	it('tells of each take whether it is for an older version, playing or not', async () => {
		const p = await made();
		const sections = p.sections.map((s, i) => (i ? s : { ...s, lyrics: 'other words\nnow' }));
		const changed = { ...p, sections };
		const { track, clip } = at(changed);
		expect(track.kind).toBe('vocals');
		expect(clip.takes.map((t) => findingsOf(changed, track, clip, t))).toEqual([
			['older'],
			['older']
		]);
		// the words don't concern the drums
		const drums = at(changed, 1);
		expect(findingsOf(changed, drums.track, drums.clip, drums.take)).toEqual([]);
	});

	it('says nothing of a recording', () => {
		const p = testSong([testSection('verse', 2)]);
		const take: Take = {
			id: 'a',
			createdAt: 0,
			origin: { type: 'recording', latency: 0 },
			assetId: null,
			from: 0,
			fit: null,
			notes: [],
			madeFor: null,
			kept: false
		};
		const clip = { id: 'c', sectionId: p.sections[0].id, start: 0, length: 8, takes: [take] };
		const track = { kind: 'recording', clips: [clip] } as unknown as Track;
		expect(findingsOf(p, track, clip as unknown as Clip, take)).toEqual([]);
	});

	it('goes by the tempo it was made in, not by the one the song has now', async () => {
		const p = setTempo(await made(), 150);
		const { track, clip, take } = at(p);
		expect(p.songs[0].fit.rate).toBeGreaterThan(1.2);
		expect(findingsOf(p, track, clip, solo(take))).not.toContain('drifts');
		expect(findingText('drifts')).toBe('Runs off the tempo');
	});
});
