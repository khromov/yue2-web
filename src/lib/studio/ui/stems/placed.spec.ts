import { describe, expect, it } from 'vitest';
import { newClip, newTrack } from '../../make/takes';
import { testSection, testSong } from '../../make/test-tools';
import type { Clip, Project } from '../../model';
import {
	barsOf,
	clipBeside,
	clipIn,
	lengthOf,
	placedClips,
	rowsOf,
	runOfClip,
	sectionsUnder,
	shownClips
} from './placed';
import type { Held } from './stems-view.svelte';

const clip = (id: string, sectionId: string | null, start: number, length: number): Clip => ({
	...newClip({ id: '' }, length),
	id,
	sectionId,
	start
});

/** Two sections of 8 beats; three tracks, the middle one empty. */
function project(): Project {
	const p = testSong([testSection('verse', 2), testSection('chorus', 2)]);
	const [a, b] = p.sections.map((s) => s.id);
	const track = (clips: Clip[]) => ({ ...newTrack('bass', ''), clips });
	return {
		...p,
		tracks: [
			track([clip('a2', b, 0, 8), clip('a1', a, 0, 8), clip('gone', 'nowhere', 0, 8)]),
			track([]),
			track([clip('c1', a, 0, 4), clip('c2', b, 4, 4), clip('c3', null, 17, 3)])
		]
	};
}
const lanes = (p: Project) => p.tracks.map((t) => placedClips(p.sections, p.meter, t));

describe('where clips lie', () => {
	it('is counted from the song’s start, in order, without those whose section is gone', () => {
		expect(lanes(project()).map((l) => l.map((c) => [c.clip.id, c.from, c.to]))).toEqual([
			[
				['a1', 0, 8],
				['a2', 8, 16]
			],
			[],
			[
				['c1', 0, 4],
				['c2', 12, 16],
				['c3', 17, 20]
			]
		]);
	});

	it('reaches past the last section when a clip does', () => {
		const p = project();
		expect(lengthOf(p)).toBe(20);
		expect(lengthOf({ ...p, tracks: p.tracks.slice(0, 2) })).toBe(16);
		expect(lengthOf({ ...p, sections: [], tracks: [] })).toBe(0);
	});
});

describe('the sections under a clip', () => {
	const under = (from: number, to: number) => sectionsUnder([0, 8, 16, 24], { from, to });

	it('are those it lies over, not those it only touches', () => {
		expect(under(8, 16)).toEqual({ first: 1, last: 1 });
		expect(under(7.99, 16.01)).toEqual({ first: 1, last: 1 });
		expect(under(4, 17)).toEqual({ first: 0, last: 2 });
		expect(under(20, 40)).toEqual({ first: 2, last: 2 });
	});

	it('are none behind the last one, or in a song without any', () => {
		expect(under(24, 30)).toBeNull();
		expect(sectionsUnder([0], { from: 0, to: 4 })).toBeNull();
	});
});

describe('the clip the panel is about', () => {
	const p = project();
	const [bass, , keys] = lanes(p);
	const at = (first: number, last = first) => ({ first, last });

	it('goes along to the section that is selected', () => {
		expect(clipIn(p, bass, at(1), 'a1')).toBe('a2');
		expect(clipIn(p, bass, at(0), 'a2')).toBe('a1');
		expect(clipIn(p, bass, at(1))).toBe('a2');
	});

	it('is none where its track has none, or several, or no section is selected', () => {
		expect(clipIn(p, [bass[0]], at(1), 'a1')).toBeNull();
		const two = [...bass, { ...bass[1], clip: { ...bass[1].clip, id: 'a3' } }];
		expect(clipIn(p, two, at(1), 'a1')).toBeNull();
		expect(clipIn(p, bass, null, 'a1')).toBeNull();
		expect(clipIn(p, bass, at(0, 1), 'a1')).toBeNull();
	});

	it('stays when it is one of several there', () => {
		const two = [...bass, { ...bass[1], clip: { ...bass[1].clip, id: 'a3' } }];
		expect(clipIn(p, two, at(1), 'a3')).toBe('a3');
	});

	it('is a section’s own before one that only reaches into it', () => {
		const long = { clip: clip('long', null, 4, 8), from: 4, to: 12 };
		expect(clipIn(p, [long, bass[1]], at(1))).toBe('a2');
		expect(clipIn(p, [long], at(1))).toBe('long');
		expect(clipIn(p, [long], at(0, 1))).toBe('long');
	});

	it('is there for its own section, also where it reaches over the end', () => {
		const over = { clip: clip('over', p.sections[0].id, 0, 9), from: 0, to: 9 };
		expect(runOfClip(p, over)).toEqual(at(0));
		expect(clipIn(p, [over], at(1), 'over')).toBeNull();
		expect(runOfClip(p, { ...over, clip: clip('free', null, 0, 9) })).toEqual(at(0, 1));
		expect(runOfClip(p, keys[2])).toBeNull();
	});
});

describe('the bars a clip touches', () => {
	const bars = (from: number, to: number) => barsOf({ beats: 4, unit: 4 }, { from, to });

	it('are counted from 1, those only begun with them', () => {
		expect(bars(20, 52)).toEqual({ from: 6, to: 13 });
		expect(bars(20, 24)).toEqual({ from: 6, to: 6 });
		expect(bars(21, 25)).toEqual({ from: 6, to: 7 });
		expect(bars(0, 3.9999)).toEqual({ from: 1, to: 1 });
	});
});

describe('clips on the same bars', () => {
	const rows = (...clips: [number, number][]) =>
		rowsOf(clips.map(([from, to]) => ({ from, to }))).map((r) => [r.row, r.rows]);

	it('lie one below the other, those beside them have all of the lane', () => {
		expect(rows([0, 8], [8, 16], [8, 16], [16, 24])).toEqual([
			[0, 1],
			[0, 2],
			[1, 2],
			[0, 1]
		]);
	});

	it('take a row again once it is free, as long as they hang together', () => {
		expect(rows([0, 8], [4, 12], [8, 16], [20, 24])).toEqual([
			[0, 2],
			[1, 2],
			[0, 2],
			[0, 1]
		]);
		expect(rows([0, 9], [0, 9], [0, 9])).toEqual([
			[0, 3],
			[1, 3],
			[2, 3]
		]);
	});

	it('don’t for a touch at an end, whatever order they come in', () => {
		expect(rows([8, 16], [0, 8.01])).toEqual([
			[0, 1],
			[0, 1]
		]);
		expect(rows()).toEqual([]);
	});
});

describe('the arrows', () => {
	const go = (id: string | null, key: string) => clipBeside(lanes(project()), id, key);

	it('go along a track and stop at its ends', () => {
		expect(go('a1', 'ArrowRight')).toBe('a2');
		expect(go('a2', 'ArrowRight')).toBeNull();
		expect(go('c3', 'ArrowLeft')).toBe('c2');
		expect([go('c2', 'Home'), go('c2', 'End')]).toEqual(['c1', 'c3']);
	});

	it('go to the nearest in time on the next track that has any', () => {
		expect(go('a1', 'ArrowDown')).toBe('c1');
		expect(go('a2', 'ArrowDown')).toBe('c2');
		expect(go('c3', 'ArrowUp')).toBe('a2');
		expect(go('a1', 'ArrowUp')).toBeNull();
	});

	it('begin with the first clip there is', () => {
		expect(go(null, 'ArrowDown')).toBe('a1');
		expect(clipBeside([[], []], null, 'ArrowDown')).toBeNull();
	});
});

describe('a clip the pointer holds', () => {
	const p = project();
	const [bass, , keys] = lanes(p);
	const source = bass[1];
	const held = (over: Partial<Held>): Held => ({
		clipId: 'a2',
		what: 'move',
		from: 12,
		to: 20,
		trackId: 'bass',
		fadeIn: 0,
		fadeOut: 0,
		copy: false,
		...over
	});
	const ids = (own: typeof bass, track: string, h: Held | null) =>
		shownClips(own, track, h, source).map((c) => [c.clip.id, c.from]);

	it('is shown where it is held, and nowhere else', () => {
		expect(ids(bass, 'bass', null)).toEqual([
			['a1', 0],
			['a2', 8]
		]);
		expect(ids(bass, 'bass', held({}))).toEqual([
			['a1', 0],
			['a2', 12]
		]);
	});

	it('is on the track it is held over', () => {
		const h = held({ trackId: 'keys' });
		expect(ids(bass, 'bass', h)).toEqual([['a1', 0]]);
		expect(ids(keys, 'keys', h).at(-1)).toEqual(['a2', 12]);
	});

	it('is a second one while it is copied', () => {
		expect(ids(bass, 'bass', held({ copy: true }))).toHaveLength(3);
	});

	it('keeps its sound in place while its start is trimmed', () => {
		const at = shownClips(bass, 'bass', held({ what: 'from', from: 10, to: 16 }), source);
		expect(at.at(-1)).toMatchObject({ from: 10, to: 16, later: 2 });
		const moved = shownClips(bass, 'bass', held({}), source);
		expect(moved.at(-1)!.later).toBe(0);
	});
});
