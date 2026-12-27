import { beforeAll, describe, expect, it } from 'vitest';
import { hashSection, type Project, type Section } from '../model';
import { bandJobs } from './band';
import { make } from './run';
import { makeAll } from './test-make';
import {
	copySection,
	moveSection,
	removeSection,
	resizeSection,
	setMeter,
	setTempo,
	splitSection
} from './sections';
import { soloJobs } from './solo';
import { sectionStates, staleAgainst, staleClips, type StaleReason } from './stale';
import { placeMade, soloStyle } from './takes';
import { SELECTION, testSection, testSong, testTools } from './test-tools';

let p: Project;
beforeAll(async () => {
	const tools = testTools();
	const song = testSong([
		testSection('verse', 2),
		testSection('lead', 2),
		testSection('chorus', 2)
	]);
	const [made] = await makeAll(tools, bandJobs(song, SELECTION));
	p = placeMade(song, made);
});

const takesIn = (q: Project) => q.tracks.flatMap((t) => t.clips.flatMap((c) => c.takes));

/** The reasons by track, of the clips of one section; the others must have none. */
function reasons(q: Project, section = 0): Partial<Record<string, StaleReason[]>> {
	const stale = staleClips(q);
	expect(stale.filter((c) => c.sectionId !== q.sections[section].id)).toEqual([]);
	return Object.fromEntries(
		stale.map((c) => [q.tracks.find((t) => t.id === c.trackId)!.kind, c.reasons])
	);
}

const changed = (over: Partial<Section>, section = 0): Project => ({
	...p,
	sections: p.sections.map((s, i) => (i === section ? { ...s, ...over } : s))
});

describe('what is out of date', () => {
	it('is nothing right after it was made', () => {
		expect(staleClips(p)).toEqual([]);
	});

	it('is the singer when the words change, not the drums', () => {
		expect(reasons(changed({ lyrics: 'other words' }))).toEqual({ vocals: ['lyrics'] });
		// the same words with a blank line more are the same words
		expect(reasons(changed({ lyrics: `${p.sections[0].lyrics}\n\n` }))).toEqual({});
	});

	it('is all that has a pitch when the chords change', () => {
		const chords = [{ chord: 'Bb', beats: 8 }];
		const why = ['chords'];
		expect(reasons(changed({ chords }))).toEqual({ vocals: why, bass: why, other: why });
	});

	it('is whoever has the tune when it changes', () => {
		const melody = [{ start: 0, length: 1, pitch: 60, velocity: 1 }];
		expect(reasons(changed({ melody }))).toEqual({ vocals: ['melody'] });
		// in the solo it is an instrument's
		expect(reasons(changed({ melody }, 1), 1)).toEqual({ other: ['melody'] });
	});

	it('is everything in another tempo, style or key', () => {
		const all = (q: Project) => new Set(staleClips(q).flatMap((c) => c.reasons));
		expect(staleClips(setTempo(p, 120))).toHaveLength(12);
		expect(all(setTempo(p, 120))).toEqual(new Set(['tempo']));
		expect(all({ ...p, style: 'metal' })).toEqual(new Set(['style']));
		expect(staleClips({ ...p, style: `${p.style}, 96 BPM` })).toEqual([]);
		expect(all({ ...p, key: 'Cm' })).toEqual(new Set(['key']));
		expect(staleClips({ ...p, key: 'C' })).toEqual([]);
	});

	it('is nothing when the style has the same tags in another order, twice or in capitals', () => {
		const tags = p.style.split(', ');
		for (const style of [
			tags.toReversed().join(', '),
			`${p.style}, ${tags[0]}`,
			`${tags.at(-1)!.toUpperCase()},\n${p.style}`
		])
			expect([style, staleClips({ ...p, style })]).toEqual([style, []]);
		expect(staleClips({ ...p, style: tags.slice(1).join(', ') })).not.toEqual([]);
	});

	it('nor is it in a copy that was split, whatever became of its halves', () => {
		const twice = copySection(p, p.sections[0].id);
		const [, { id }] = twice.sections;
		const q = splitSection(twice, id, 1);
		const [, first, second] = q.sections;
		const style = p.style.split(', ').toReversed().join(', ');
		const sung = q.sections.map((s) => (s === second ? { ...s, lyrics: 'other' } : s));
		expect(staleClips({ ...q, style })).toEqual([]);
		expect(staleClips(moveSection({ ...q, style }, first.id, 4))).toEqual([]);
		expect(reasons({ ...q, style, sections: sung }, 2)).toEqual({ vocals: ['lyrics'] });
		// and in another style it is the style alone
		const why = staleClips({ ...q, style: 'metal' }).flatMap((c) => c.reasons);
		expect(new Set(why)).toEqual(new Set(['style']));
	});

	it('is told of takes from before the tags were compared as it was then', () => {
		// their hash has the style in it as it was written
		const old = (q: Project): Project => ({
			...q,
			tracks: q.tracks.map((t) => ({
				...t,
				clips: t.clips.map((c) => {
					const s = q.sections.find((x) => x.id === c.sectionId)!;
					const madeFor = hashSection(q, s, q.style);
					return { ...c, takes: c.takes.map((take) => ({ ...take, madeFor })) };
				})
			}))
		});
		const q = old(copySection(p, p.sections[0].id));
		expect(takesIn(q)[0].madeFor).not.toBe(takesIn(p)[0].madeFor);
		expect(staleClips(q)).toEqual([]);
		// one is split like any other: it is up to date for good then
		const split = splitSection(q, q.sections[1].id, 1);
		expect(staleClips(moveSection(split, split.sections[1].id, 4))).toEqual([]);
	});

	it('is a section with more bars than there is music for', () => {
		const q = resizeSection(p, p.sections[0].id, 3);
		expect(reasons(q).drums).toEqual(['bars']);
		expect(sectionStates(q)[0]).toMatchObject({ silent: false, open: 4, reasons: ['bars'] });
		expect(sectionStates(q)[1]).toMatchObject({ open: 0, reasons: [] });
	});

	it('is told of the half that changed, after a split, and of a copy', () => {
		const q = splitSection(p, p.sections[0].id, 1);
		const half = { ...q.sections[1], lyrics: 'other' };
		const later = { ...q, sections: q.sections.map((s, i) => (i === 1 ? half : s)) };
		expect(reasons(later, 1)).toEqual({ vocals: ['lyrics'] });
		const twice = copySection(p, p.sections[0].id);
		const copy = { ...twice.sections[1], lyrics: 'second verse' };
		const sung = { ...twice, sections: twice.sections.map((s, i) => (i === 1 ? copy : s)) };
		expect(reasons(sung, 1)).toEqual({ vocals: ['lyrics'] });
	});

	it('is told of a copy as before, after its original was split', () => {
		const verse = {
			...p.sections[0],
			melody: [5, 0].map((start) => ({ start, length: 1, pitch: 60, velocity: 1 }))
		};
		const [song] = p.songs;
		const tuned: Project = {
			...p,
			sections: [verse, ...p.sections.slice(1)],
			songs: [{ ...song, sections: [verse, ...song.sections.slice(1)] }]
		};
		const q = splitSection(copySection(tuned, verse.id), verse.id, 1);
		const change = (over: Partial<Section>) => ({
			...q,
			sections: q.sections.map((s, i) => (i === 2 ? { ...s, ...over } : s))
		});
		expect(q.sections[2].bars).toBe(2);
		expect(reasons(change({ lyrics: 'other' }), 2)).toEqual({ vocals: ['lyrics'] });
		const [first, last] = verse.chords;
		const why = ['chords'];
		const pitched = { vocals: why, bass: why, other: why };
		expect(reasons(change({ chords: [first, { ...last, chord: 'Bb' }] }), 2)).toEqual(pitched);
		expect(reasons(change({ melody: verse.melody.slice(0, 1) }), 2)).toEqual({
			vocals: ['melody']
		});
		expect(reasons(change({ bars: 3 }), 2).drums).toEqual(['bars']);
	});

	it('is not the length of either half of a copy that was split', () => {
		const twice = copySection(p, p.sections[0].id);
		const q = splitSection(twice, twice.sections[1].id, 1);
		const words = (i: number): Project => ({
			...q,
			sections: q.sections.map((s, k) => (k === i ? { ...s, lyrics: 'other' } : s))
		});
		expect(staleClips(q)).toEqual([]);
		expect(reasons(words(1), 1)).toEqual({ vocals: ['lyrics'] });
		expect(reasons(words(2), 2)).toEqual({ vocals: ['lyrics'] });
		// but one is cut off where the other is gone, or somewhere else
		const alone = removeSection(words(1), q.sections[2].id);
		expect(reasons(alone, 1).drums).toEqual(['bars']);
		const apart = moveSection(words(1), q.sections[2].id, 4);
		expect(reasons(apart, 1).drums).toEqual(['bars']);
		// or where another band plays there, from the same place of its own song
		const [song] = p.songs;
		const other: Project = {
			...words(1),
			songs: [song, { ...song, id: 'other' }],
			tracks: q.tracks.map((t) => ({
				...t,
				clips: t.clips.map((c) =>
					c.sectionId === q.sections[2].id
						? {
								...c,
								takes: c.takes.map((x) => ({ ...x, origin: { type: 'split', songId: 'other' } }))
							}
						: c
				)
			}))
		};
		expect(reasons(other, 1).drums).toEqual(['bars']);
		// the song knows the halves of its own section, also when one of them is gone
		const own = splitSection(p, p.sections[0].id, 1);
		const left = removeSection(own, own.sections[1].id);
		const sung = left.sections.map((s, i) => (i ? s : { ...s, lyrics: 'other' }));
		expect(reasons({ ...left, sections: sung })).toEqual({ vocals: ['lyrics'] });
		// and one that was drawn out over the other has bars too many
		expect(reasons(resizeSection(words(1), q.sections[1].id, 2), 1).drums).toBeUndefined();
		expect(reasons(resizeSection(words(1), q.sections[1].id, 3), 1).drums).toEqual(['bars']);
	});

	it('is compared in the bars of its own time after the meter has changed', () => {
		const q = setMeter(p, { beats: 3, unit: 4 });
		expect(new Set(staleClips(q).flatMap((c) => c.reasons))).toContain('meter');
		expect(staleClips(q)).toHaveLength(12);
	});

	it('is compared with the part of the song’s section it is over', () => {
		const [song] = p.songs;
		const later = {
			...p.sections[0],
			bars: 1,
			chords: song.sections[0].chords.slice(1),
			melody: [{ start: 1, length: 1, pitch: 60, velocity: 1 }]
		};
		const melody = [0, 5].map((start) => ({ start, length: 1, pitch: 60, velocity: 1 }));
		const sections = song.sections.map((s, i) => (i ? s : { ...s, melody }));
		const second = { index: 0, within: 4, ends: [4] };
		const first = { ...second, within: 0 };
		expect(staleAgainst(p, { ...song, sections }, second, later, p.style)).toEqual([]);
		expect(staleAgainst(p, { ...song, sections }, first, later, p.style)).toEqual([
			'chords',
			'melody'
		]);
	});

	it('can’t be said when the song is gone', () => {
		const q = { ...changed({ lyrics: 'other' }), songs: [] };
		expect(reasons(q)).toEqual({
			vocals: ['unknown'],
			drums: ['unknown'],
			bass: ['unknown'],
			other: ['unknown']
		});
	});
});

it('asks an instrument made alone about its own style', async () => {
	const jobs = soloJobs(p, SELECTION, {
		run: { first: 0, last: 0 },
		kind: 'bass',
		style: p.tracks[2].style,
		takes: 1
	});
	const q = placeMade(p, await make(testTools(), jobs[0]), { use: true });
	const bass = (r: Project) => staleClips(r).filter((c) => c.trackId === p.tracks[2].id);
	expect(bass({ ...q, style: 'metal' }).map((c) => c.sectionId)).toEqual([
		q.sections[1].id,
		q.sections[2].id
	]);
	const fretless = { ...q.tracks[2], style: 'solo fretless bass' };
	const other = { ...q, style: 'metal', tracks: q.tracks.map((t, i) => (i === 2 ? fretless : t)) };
	expect(bass(other)[0].reasons).toEqual(['style']);
	// also when nothing else has changed: what the song was made for says nothing of the track's words
	const alone = { ...q, tracks: other.tracks };
	expect(staleClips(alone).map((c) => [c.sectionId, c.reasons])).toEqual([
		[q.sections[0].id, ['style']]
	]);
	expect(staleClips(q)).toEqual([]);
	expect(staleClips({ ...alone, songs: [] })).toEqual([]);
});

it('asks one whose track has no words about those it is made with then', async () => {
	const p2 = { ...p, tracks: p.tracks.map((t, i) => (i === 2 ? { ...t, style: ' ' } : t)) };
	const style = soloStyle('bass', p2.style);
	const job = soloJobs(p2, SELECTION, { run: { first: 0, last: 0 }, kind: 'bass', style })[0];
	const q = placeMade(p2, await make(testTools(), job), { use: true });
	expect(staleClips(q)).toEqual([]);
	const reasons = (r: Project) =>
		staleClips(r).filter((c) => c.trackId === p.tracks[2].id && c.sectionId === p.sections[0].id);
	const words = { ...q.sections[0], lyrics: 'other' };
	expect(reasons({ ...q, sections: [words, ...q.sections.slice(1)] })).toEqual([]);
	// the song's own style has another bass now, and so would the next take
	expect(reasons({ ...q, style: 'upright bass' }).map((c) => c.reasons)).toEqual([['style']]);
});
