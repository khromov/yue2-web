import { describe, expect, it } from 'vitest';
import { defaultRequest } from '../../yue2/request';
import type { Song } from '../model';
import { bandScore, writeScore } from '../theory/score';
import {
	askedStarts,
	beatSeconds,
	cutFrame,
	placeInSong,
	retime,
	sameMusic,
	songHead,
	songStarts
} from './songs';
import { SELECTION, testSection, testSong } from './test-tools';

const form = testSong([testSection('verse', 2), testSection('chorus', 1)], {
	tempo: 97,
	meter: { beats: 6, unit: 8 },
	key: 'F#m'
});
const song: Song = {
	id: 'a',
	createdAt: 0,
	kind: 'band',
	selection: SELECTION,
	request: { ...defaultRequest(), abc: writeScore(bandScore(form)) },
	abcIds: null,
	tokens: Array.from({ length: 200 }, (_, k) => k),
	latents: false,
	assetId: '',
	fit: { offset: 0.1, rate: 1, confidence: 1 },
	sections: form.sections,
	parentId: null,
	outcome: { share: null, heard: null, slip: null }
};
const project = { tempo: 97, meter: form.meter };

it('knows what a song was made in, whatever the project is in now', () => {
	expect(songHead(song)).toEqual({ tempo: 97, meter: { beats: 6, unit: 8 }, key: 'F#m' });
	expect(songStarts(song, { beats: 4, unit: 4 })).toEqual([0, 6, 9]);
	const bare = { ...song, request: { ...song.request, abc: '' } };
	expect(songHead(bare)).toBeNull();
	expect(songStarts(bare, { beats: 4, unit: 4 })).toEqual([0, 8, 12]);
});

it('cuts in front of a beat, with time for the crossfade', () => {
	for (const rate of [0.98, 1, 1.013])
		for (let beat = 0; beat < 40; beat++) {
			const fit = { offset: 0.057, rate, confidence: 1 };
			const at = beatSeconds(fit, beat, 97);
			const before = at - cutFrame(fit, beat, 97) / 25;
			expect(before).toBeGreaterThanOrEqual(beat ? 0.03 - 1e-9 : 0);
			expect(before).toBeLessThan(0.07 + 1e-9);
			// the same moment of the sound, in a project of another tempo
			expect(beatSeconds(retime(fit, 97, 131), beat, 131)).toBeCloseTo(at);
		}
});

describe('what a take plays', () => {
	const beat = 60 / 97;
	const place = (from: number, start: number, sectionId: string | null = 'x') =>
		placeInSong(song, { start, sectionId }, { from: from * beat }, project);

	it('is told by its place in the song', () => {
		expect(place(6, 0)).toMatchObject({ index: 1, within: 0 });
		// a clip that starts later in its section, or a little before it
		expect(place(8, 2)).toMatchObject({ index: 1, within: 0 });
		expect(place(5.75, -0.25)).toMatchObject({ index: 1, within: 0 });
		expect(place(4, 1)).toMatchObject({ index: 0, within: 3, ends: [3] });
		expect(place(9.5, 0)).toBeNull();
	});

	it('is counted from the clip where that has no section', () => {
		expect(place(8, 2, null)).toMatchObject({ index: 1, within: 2, ends: [1] });
	});
});

it('knows what the model was asked for, also where a section was split since', () => {
	const [verse, chorus] = song.sections;
	const halves = [
		{ ...verse, bars: 1 },
		{ ...verse, id: 'later', bars: 1 }
	];
	const split: Song = { ...song, sections: [...halves, chorus] };
	expect(songStarts(split, form.meter)).toEqual([0, 3, 6, 9]);
	expect(askedStarts(split, form.meter)).toEqual([0, 6, 9]);
	const at = (beat: number) =>
		placeInSong(split, { start: 0, sectionId: 'x' }, { from: (beat * 60) / 97 }, project)!;
	expect(at(0)).toMatchObject({ index: 0, within: 0, ends: [3, 6] });
	expect(at(3)).toMatchObject({ index: 1, within: 0, ends: [3] });
	expect(at(6)).toMatchObject({ index: 2, ends: [3] });
	// a score of something else, or none, says nothing of these sections
	const other = { ...split, sections: [...halves, { ...chorus, bars: 2 }] };
	expect(askedStarts(other, form.meter)).toEqual([0, 3, 6, 12]);
	const shifted = { ...split, sections: [halves[0], { ...verse, bars: 2 }] };
	expect(askedStarts(shifted, form.meter)).toEqual([0, 3, 9]);
	const bare = { ...split, request: { ...song.request, abc: '' } };
	expect(askedStarts(bare, form.meter)).toEqual([0, 3, 6, 9]);
});

it('knows music that one song took over from another', () => {
	// two frames more in front, and another chorus
	const later: Song = {
		...song,
		id: 'b',
		fit: { ...song.fit, offset: 0.18 },
		tokens: [500, 501, ...song.tokens.slice(0, 92), ...Array<number>(108).fill(7)]
	};
	const same = (index: number) => sameMusic({ song, index }, { song: later, index }, project);
	expect([same(0), same(1)]).toEqual([true, false]);
	// the cut before it a frame off, as happens where lengths are rounded
	const rounded = { ...later, fit: { ...song.fit, offset: 0.2 } };
	expect(sameMusic({ song, index: 0 }, { song: rounded, index: 0 }, project)).toBe(true);
	const other = { ...later, tokens: later.tokens.map((t, k) => (k === 60 ? 9 : t)) };
	expect(sameMusic({ song, index: 0 }, { song: other, index: 0 }, project)).toBe(false);
});
