import { describe, expect, it } from 'vitest';
import { asset, clip, project, section, take, tone, track } from '../../audio/test-project';
import { sectionStates, type SectionState } from '../../make/stale';
import type { Project, Track } from '../../model';
import { checksFor, placeOf, type Check, type CheckFacts } from './checks';
import { whatGoes } from './going';
import type { Kind } from './kinds';

const a = asset(tone(16, 200));
const chords = [{ chord: 'Am', beats: 8 }];
const sections = [section(2, { chords }), section(2, { chords }), section(2, { chords })];
const [one, two, three] = sections.map((s) => s.id);
const over = (ids: string[], length = 8) =>
	ids.map((sectionId) => clip(0, length, take(a.id), { sectionId }));
const song = (tracks: Track[], o: Partial<Project> = {}) =>
	project(tracks, [a], { sections, ...o });

const all = { first: 0, last: 2 };
function checks(p: Project, o: Partial<CheckFacts> & { kind?: Kind; run?: typeof all } = {}) {
	const { kind = 'mix', run = all, ...facts } = o;
	return checksFor(kind, p, run, {
		states: sectionStates(p),
		lost: [],
		making: new Set(),
		guide: true,
		going: whatGoes(p, run, facts.lost ?? []),
		...facts
	});
}

describe('what to look at before exporting', () => {
	it('is nothing when all is made, heard and up to date', () => {
		expect(checks(song([track(over([one, two, three]))]))).toEqual([]);
	});

	it('names the sections in which nothing is made, those of the part alone', () => {
		const p = song([track(over([one]))]);
		expect(checks(p)).toEqual([{ type: 'silent', sectionIds: [two, three], guide: true }]);
		expect(checks(p, { run: { first: 0, last: 0 } })).toEqual([]);
		// not while they are being made: that is said instead
		expect(checks(p, { making: new Set([two, three]) })).toEqual([{ type: 'making' }]);
	});

	it('takes a file that lies over the whole song for something that plays', () => {
		const backing = track([clip(0, 24, take(a.id))]);
		expect(checks(song([backing]))).toEqual([]);
		// up to the middle of the second section: the third is silent
		const short = track([clip(0, 12, take(a.id))]);
		expect(checks(song([short]))).toMatchObject([{ type: 'silent', sectionIds: [three] }]);
	});

	it('puts what is out of date for the same reason on one line', () => {
		const p = song([track(over([one, two, three]))]);
		const states = sectionStates(p).map((s, i): SectionState => ({
			...s,
			reasons: i === 1 ? ['lyrics', 'chords'] : ['tempo']
		}));
		expect(checks(p, { states })).toEqual([
			{ type: 'stale', sectionIds: [one, three], reasons: ['tempo'] },
			{ type: 'stale', sectionIds: [two], reasons: ['lyrics', 'chords'] }
		]);
	});

	it('tells of a gap at the end of a section, but not of a hair', () => {
		expect(checks(song([track(over([one, two, three], 6))]))).toEqual([
			{ type: 'open', sectionIds: [one, two, three] }
		]);
		expect(checks(song([track(over([one, two, three], 7.5))]))).toEqual([]);
	});

	it('tells what is muted, and what solo leaves alone', () => {
		const full = track(over([one, two, three]));
		const muted = track(over([one]), { mute: true });
		const down = track(over([two]), { level: -60 });
		expect(checks(song([full, muted, down, track([], { mute: true })]))).toEqual([
			{ type: 'muted', trackIds: [muted.id, down.id] }
		]);
		const solo = track(over([one, two, three]), { solo: true });
		expect(checks(song([full, solo]))).toEqual([{ type: 'solo', trackIds: [solo.id] }]);
		// solo on the only one there is takes nothing away
		expect(checks(song([solo]))).toEqual([]);
	});

	it('tells of sounds that are gone, where they would be heard', () => {
		const b = asset(tone(16, 300));
		const full = track(over([one, two, three]));
		const gone = track([clip(0, 8, take(b.id), { sectionId: one })]);
		const p = { ...song([full, gone]), assets: [a, b] };
		const lost: Check = { type: 'lost', trackIds: [gone.id], clipId: gone.clips[0].id };
		expect(checks(p, { lost: [b.id] })).toEqual([lost]);
		expect(checks(p, { lost: [b.id], run: { first: 1, last: 2 } })).toEqual([]);
		const mute = { ...p, tracks: [full, { ...gone, mute: true }] };
		expect(checks(mute, { lost: [b.id] })).toEqual([]);
		// a project's file has the takes that are not heard as well
		expect(checks(mute, { lost: [b.id], kind: 'project' })).toEqual([lost]);
	});

	it('asks for chords where the notes go out, and for nothing with the lyrics', () => {
		const bare = section(2, { chords: [{ chord: '', beats: 8 }] });
		const p = song([], { sections: [...sections, bare] });
		const run = { first: 0, last: 3 };
		expect(checks(p, { kind: 'midi', run })).toEqual([
			{ type: 'chordless', sectionIds: [bare.id] }
		]);
		expect(checks(p, { kind: 'lyrics', run })).toEqual([]);
	});

	it('leads to the tab where it is put right', () => {
		expect(placeOf({ type: 'solo', trackIds: [] })).toBe('levels');
		expect(placeOf({ type: 'chordless', sectionIds: [] })).toBe('song');
		expect(placeOf({ type: 'stale', sectionIds: [], reasons: [] })).toBe('stems');
	});
});
