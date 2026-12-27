import { describe, expect, it } from 'vitest';
import { asset, clip, project, section, take, tone, track } from '../../audio/test-project';
import { sectionStarts, type Project } from '../../model';
import { fileKey, placeIn, sectionsIn, whatGoes } from './going';

// three sections of 4 s at 120 a minute, two tracks over all of them
const a = asset(tone(12, 200));
const b = asset(tone(12, 300));
const sections = [section(2), section(2), section(2)];
const p = project(
	[
		track(
			sections.map((s, i) => clip(0, 8, take(a.id, i * 4), { sectionId: s.id })),
			{ name: 'A' }
		),
		track([clip(8, 8, take(b.id))], { name: 'B' })
	],
	[a, b],
	{ sections }
);
const all = { first: 0, last: 2 };
const change = (i: number, fields: object): Project => ({
	...p,
	tracks: p.tracks.map((t, k) => (k === i ? { ...t, ...fields } : t))
});
const namesOf = (tracks: { name: string }[]) => tracks.map((t) => t.name);

describe('what goes into a file', () => {
	it('is what is heard in the part, and names what is left out', () => {
		expect(namesOf(whatGoes(p, all).heard)).toEqual(['A', 'B']);
		// B plays in the second section alone: in the first it is neither heard nor missed
		const first = whatGoes(p, { first: 0, last: 0 });
		expect([namesOf(first.heard), namesOf(first.left)]).toEqual([['A'], []]);
		const muted = whatGoes(change(1, { mute: true }), all);
		expect([namesOf(muted.heard), namesOf(muted.left)]).toEqual([['A'], ['B']]);
		const solo = whatGoes(change(1, { solo: true }), all);
		expect([namesOf(solo.heard), namesOf(solo.left)]).toEqual([['B'], ['A']]);
		expect(solo.takeIds).toEqual(new Set([p.tracks[1].clips[0].active]));
		expect(namesOf(whatGoes(change(1, { level: -60 }), all).left)).toEqual(['B']);
	});

	it('goes without the sounds that are gone', () => {
		const going = whatGoes(p, all, [b.id]);
		expect(namesOf(going.heard)).toEqual(['A']);
		expect(going.project.assets.map((x) => x.id)).toEqual([a.id]);
	});
});

describe('whether a file is still what the song is', () => {
	const key = (q: Project, run = all, kind: 'mix' | 'stems' = 'mix') =>
		fileKey(whatGoes(q, run), kind, 'wav24');

	it('is, after changes that no sample depends on', () => {
		const words = { ...sections[0], lyrics: 'new words' };
		expect(key({ ...p, name: 'New', sections: [words, ...sections.slice(1)] })).toBe(key(p));
		const other = clip(0, 8, take(b.id));
		const silent = track([other], { mute: true });
		expect(key({ ...p, tracks: [...p.tracks, silent] })).toBe(key(p));
	});

	it.each<[string, Project]>([
		['a level', change(0, { level: -3 })],
		['the master', { ...p, masterLevel: -1 }],
		['pan', change(0, { pan: 0.2 })],
		['mute', change(0, { mute: true })],
		['tempo', { ...p, tempo: 121 }],
		['a fade', change(1, { clips: p.tracks[1].clips.map((c) => ({ ...c, fadeOut: 1 })) })],
		['another take', change(1, { clips: [clip(8, 8, take(a.id))] })]
	])('is not, after a change of %s', (_what, q) => {
		expect(key(q)).not.toBe(key(p));
	});

	it('depends on the part, the kind and the format', () => {
		expect(key(p, { first: 0, last: 1 })).not.toBe(key(p));
		expect(key(p, all, 'stems')).not.toBe(key(p));
		expect(fileKey(whatGoes(p, all), 'mix', 'mp3')).not.toBe(key(p));
		// the names of the stems are those of the files in the ZIP
		const named = change(0, { name: 'Other' });
		expect(key(named)).toBe(key(p));
		expect(key(named, all, 'stems')).not.toBe(key(p, all, 'stems'));
	});
});

describe('places on the map', () => {
	const span = { from: 4 * 48000, to: 12 * 48000 };

	it('are shares of the part shown', () => {
		expect(placeIn(p, p.tracks[1].clips[0], span)).toEqual({ left: 0, width: 0.5 });
		expect(placeIn(p, p.tracks[0].clips[0], span)).toBeNull();
		// one that begins before it sticks out
		expect(placeIn(p, clip(4, 8, take(a.id)), span)).toEqual({ left: -0.25, width: 0.5 });
	});

	it('has the sections of the run, and none where the last sounds ring', () => {
		const long = { from: 0, to: 16 * 48000 };
		expect(sectionsIn(p, all, sectionStarts(p), long)).toEqual([
			{ index: 0, left: 0, width: 0.25 },
			{ index: 1, left: 0.25, width: 0.25 },
			{ index: 2, left: 0.5, width: 0.25 }
		]);
		const run = { first: 1, last: 2 };
		expect(sectionsIn(p, run, sectionStarts(p), span).map((s) => [s.index, s.left])).toEqual([
			[1, 0],
			[2, 0.5]
		]);
	});
});
