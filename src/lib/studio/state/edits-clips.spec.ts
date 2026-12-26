import { describe, expect, it } from 'vitest';
import { placeInSound } from '../audio/plan';
import { bandJobs } from '../make/band';
import { makeAll } from '../make/test-make';
import { setTempo } from '../make/sections';
import { newClip, newTrack, placeMade } from '../make/takes';
import { frozen, SELECTION, testSection, testSong, testTools } from '../make/test-tools';
import type { Project, Take } from '../model';
import { waveOf } from './waves.svelte';
import { copyClip, nudgeTake, setRunStrength, speedTake } from './edits';

const take = (id: string) => ({ id, from: 1.5, origin: { type: 'recording', latency: 0 } }) as Take;

function project(): Project {
	const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
	const clip = {
		...newClip(p.sections[0], 8),
		id: 'c',
		takes: [take('a'), take('b')],
		active: 'b'
	};
	const [bass, keys] = [newTrack('bass', ''), newTrack('keys', '')];
	return frozen({
		...p,
		tracks: [
			{ ...bass, id: 'bass', clips: [{ ...clip, gain: -3 }] },
			{ ...keys, id: 'keys' }
		]
	});
}

describe('a clip once more', () => {
	it('plays the same take, with ids of its own, in the section it is put into', () => {
		const p = project();
		const q = copyClip(p, 'c', 8, { copy: 'new' });
		const [old, copy] = q.tracks[0].clips;
		expect(old).toBe(p.tracks[0].clips[0]);
		expect(copy).toMatchObject({
			id: 'new',
			sectionId: p.sections[1].id,
			start: 0,
			length: 8,
			gain: -3
		});
		expect(copy.takes.map((t) => t.from)).toEqual([1.5, 1.5]);
		expect(copy.takes.map((t) => t.id)).not.toContain('b');
		expect(copy.active).toBe(copy.takes[1].id);
	});

	it('goes to another track when one is named', () => {
		const q = copyClip(project(), 'c', 4, { trackId: 'keys' });
		expect(q.tracks[0].clips).toHaveLength(1);
		// over two sections it belongs to neither
		expect(q.tracks[1].clips[0]).toMatchObject({ sectionId: null, start: 4 });
	});

	it('changes nothing for a clip that is not there', () => {
		const p = project();
		expect(copyClip(p, 'nope', 0)).toBe(p);
	});
});

describe('the strength of several sections', () => {
	it('is one for all of them, and taken away together', () => {
		const p = project();
		const q = setRunStrength(p, { first: 0, last: 1 }, { style: 2, lyrics: 1 });
		expect(q.sections.map((s) => s.strength)).toEqual([
			{ style: 2, lyrics: 1 },
			{ style: 2, lyrics: 1 }
		]);
		const back = setRunStrength(q, { first: 1, last: 1 }, null);
		expect(back.sections.map((s) => s.strength)).toEqual([{ style: 2, lyrics: 1 }, null]);
	});
});

describe('a take heard later', () => {
	/** Where each track's sound begins in the first section, in samples. */
	const begins = (p: Project) =>
		p.tracks.map((t) => waveOf(p, t.clips[0], t.clips[0].takes[0])!.from);

	it('is all of its song’s, when the model made it', async () => {
		const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
		const [made] = await makeAll(testTools(), bandJobs(p, SELECTION));
		const q = placeMade(p, made);
		const later = nudgeTake(q, q.tracks[0].clips[0].takes[0].id, 0.01);
		// a sound that is heard later begins earlier in itself
		expect(begins(later)).toEqual(begins(q).map((x) => x - 480));
		expect(begins(later).length).toBeGreaterThan(1);
	});

	it('is so by as much as was asked for, however much faster than it was made it plays', async () => {
		const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
		const [made] = await makeAll(testTools(), bandJobs(p, SELECTION));
		const inSong = (q: Project, i: number) => {
			const [t] = q.tracks[0].clips[i].takes;
			return placeInSound(t.fit, t.from).from;
		};
		for (const by of [0.5, 1.25, 2]) {
			const q = setTempo(placeMade(p, made), p.tempo * by);
			const later = nudgeTake(q, q.tracks[0].clips[1].takes[0].id, 0.1);
			for (const i of [0, 1]) expect(inSong(later, i)).toBeCloseTo(inSong(q, i) - 0.1, 9);
		}
	});

	it('goes with the start of its song alone, where that was made again and keeps a time of its own', async () => {
		const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
		const [made] = await makeAll(testTools(), bandJobs(p, SELECTION));
		const placed = placeMade(p, made);
		const own = { offset: 0.04, rate: 0.8, confidence: 1 };
		const [first, ...others] = placed.tracks;
		const [clip, ...clips] = first.clips;
		const start = { ...clip.takes[0], fit: own, from: 1.5 };
		const tracks = [{ ...first, clips: [{ ...clip, takes: [start] }, ...clips] }, ...others];
		const songs = [{ ...placed.songs[0], openings: [{ id: 'again', until: 8, fit: own }] }];
		const q = { ...placed, tracks, songs };
		const at = (r: Project) => {
			const { fit, from } = r.tracks[0].clips[0].takes[0];
			return {
				fit: fit!,
				inSong: placeInSound(fit, from).from,
				sound: fit!.offset + from * fit!.rate
			};
		};
		const later = nudgeTake(q, start.id, 0.1);
		expect(at(later).inSong).toBeCloseTo(at(q).inSong - 0.1, 9);
		const faster = speedTake(q, start.id, 1.1);
		expect(at(faster).fit.rate).toBeCloseTo(0.88, 9);
		expect(at(faster).sound).toBeCloseTo(at(q).sound, 9);
		for (const r of [later, faster]) {
			expect(r.songs[0].openings![0].fit).toEqual(at(r).fit);
			expect([r.songs[0].fit, r.tracks[0].clips[1]]).toEqual([q.songs[0].fit, clips[0]]);
		}
	});

	it('goes with what it was cut from, where its clip was pulled out over the end of such a start', async () => {
		const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
		const [made] = await makeAll(testTools(), bandJobs(p, SELECTION));
		const placed = placeMade(p, made);
		const own = { offset: 0.04, rate: 0.8, confidence: 1 };
		// two beats of the start
		const tracks = placed.tracks.map((t) => ({
			...t,
			clips: t.clips.map((c, i) =>
				i ? { ...c, takes: c.takes.map((x) => ({ ...x, from: x.from - 1.2 })) } : c
			)
		}));
		const songs = [{ ...placed.songs[0], openings: [{ id: 'again', until: 8, fit: own }] }];
		const q = { ...placed, tracks, songs };
		const { id, fit, from } = q.tracks[0].clips[1].takes[0];
		const later = nudgeTake(q, id, 0.1);
		const faster = speedTake(q, id, 1.1);
		const is = [later, faster].map((r) => r.tracks[0].clips[1].takes[0].fit!);
		expect(is[0].offset).toBeCloseTo(fit!.offset - 0.1, 9);
		expect(is[1].rate).toBeCloseTo(fit!.rate * 1.1, 9);
		expect(is[1].offset + from * is[1].rate).toBeCloseTo(fit!.offset + from * fit!.rate, 9);
		for (const [i, r] of [later, faster].entries()) {
			expect(r.songs[0].fit).toEqual(is[i]);
			expect(r.songs[0].openings![0].fit).toEqual(own);
		}
	});

	it('is its own, when somebody recorded it', () => {
		const p = testSong([testSection('verse', 2)]);
		const own = { ...take('r'), origin: { type: 'recording', latency: 0 } } as Take;
		const clip = { ...newClip(p.sections[0], 8), takes: [own, take('x')], active: 'r' };
		const q = { ...p, tracks: [{ ...newTrack('recording', ''), clips: [clip] }] };
		const takes = nudgeTake(q, 'r', -0.01).tracks[0].clips[0].takes;
		expect(takes.map((t) => t.from)).toEqual([1.51, 1.5]);
	});

	it('and at another speed keeps the start of its clip, and all of the song goes along', async () => {
		const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
		const [made] = await makeAll(testTools(), bandJobs(p, SELECTION));
		const q = placeMade(p, made);
		const chorus = q.tracks[0].clips[1];
		const r = speedTake(q, chorus.takes[0].id, 1.01);
		const [was, is] = [q, r].map((x) =>
			waveOf(x, x.tracks[2].clips[1], x.tracks[2].clips[1].takes[0])!
		);
		expect(is.from).toBeCloseTo(was.from, 3);
		expect(is.to - is.from).toBeCloseTo((was.to - was.from) * 1.01, 3);
		expect(r.songs[0].fit).toMatchObject({ rate: 1.01, confidence: 1 });
		expect(speedTake(q, 'r', 1.01)).toBe(q);
	});
});
