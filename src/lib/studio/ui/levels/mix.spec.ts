import { describe, expect, it } from 'vitest';
import { frozen } from '../../make/test-tools';
import type { Project, StemKind } from '../../model';
import {
	hasLevels,
	levelsOf,
	startLevels,
	unknownOf,
	voicesOf,
	whyNoStart,
	withLevels,
	withNews,
	type Start
} from './mix';
import { sum } from './balance';
import { deskSong, take, track } from './test-desk';

const all = () => true;
const song = (...kinds: StemKind[]) => frozen(deskSong(kinds));
const change = (p: Project, i: number, over: object): Project => ({
	...p,
	tracks: p.tracks.map((t, k) => (k === i ? { ...t, ...over } : t))
});

describe('levels taken down', () => {
	it('come back as they were, clips’ own ones too', () => {
		const p = song('vocals', 'bass');
		const before = levelsOf(p);
		const { clips } = p.tracks[1];
		const turned = {
			...change(p, 1, {
				level: -9,
				pan: 0.5,
				mute: true,
				clips: [{ ...clips[0], gain: 3 }, clips[1]]
			}),
			masterLevel: -2
		};
		expect([hasLevels(p, before), hasLevels(turned, before)]).toEqual([true, false]);
		expect(withLevels(turned, before)).toEqual(p);
		expect(withLevels(p, before)).toBe(p);
	});

	it('leave alone what came since: another take’s gain, another track', () => {
		const p = song('vocals', 'bass');
		const before = levelsOf(p);
		const [first] = p.tracks[1].clips;
		const other = take('bass');
		const chosen = { ...first, takes: [...first.takes, other], active: other.id, gain: -7 };
		const later: Project = change(p, 1, { clips: [chosen] });
		later.tracks.push({ ...track('drums', []), level: -4 });
		expect(withLevels(later, before)).toBe(later);

		// and learn them, so that they can be compared from then on
		const learnt = withNews(before, later);
		expect(withNews(learnt, later)).toBe(learnt);
		expect(withNews(before, p)).toBe(before);
		const moved = change(change(later, 2, { level: 0 }), 0, { level: 2 });
		expect(withLevels(moved, learnt).tracks.map((t) => t.level)).toEqual([0, 0, -4]);
	});
});

const LOUD: Record<string, number> = { vocals: -24, drums: -18, bass: -20, other: -40 };
const loudOf = (p: Project) => (id: string) =>
	LOUD[p.tracks.find((t) => t.id === id)!.kind] ?? null;
const begin = (p: Project, start: Start, made = () => 0) =>
	withLevels(p, startLevels(p, start, loudOf(p), made));
/** How loud a track is after its fader. */
const after = (p: Project, kind: StemKind) => {
	const t = p.tracks.find((x) => x.kind === kind)!;
	return LOUD[kind] + t.level;
};

describe('a quick start', () => {
	it('puts the voice in front: as loud as the band, or as near as is good for it', () => {
		const p = begin(song('vocals', 'drums', 'bass', 'other'), 'voice');
		const [voice, ...band] = p.tracks.map((t) => t.level);
		expect(voice).toBe(3);
		// the band stays as it was among itself
		expect(new Set(band).size).toBe(1);
		const others = sum((['drums', 'bass', 'other'] as const).map((k) => after(p, k)))!;
		expect(after(p, 'vocals') - others).toBeCloseTo(0, 0);
		// a voice that is loud already still comes out a little
		LOUD.vocals = -5;
		const loud = begin(song('vocals', 'drums'), 'voice').tracks.map((t) => t.level);
		expect(loud).toEqual([1, -1]);
		LOUD.vocals = -24;
	});

	it('brings a muted voice back, and leaves other muted stems out of it', () => {
		const p = change(change(song('vocals', 'drums', 'other'), 0, { mute: true }), 2, {
			mute: true
		});
		const { tracks } = begin(p, 'voice');
		expect(tracks.map((t) => t.mute)).toEqual([false, false, true]);
		expect(tracks[2].level).toBe(0);
	});

	it('takes a recording for the voice where the vocals are muted for it', () => {
		const p = song('vocals', 'drums', 'recording');
		expect(voicesOf(p, all).map((t) => t.kind)).toEqual(['vocals']);
		expect(voicesOf(change(p, 0, { mute: true }), all).map((t) => t.kind)).toEqual(['recording']);
	});

	describe('with a recording', () => {
		const p = song('vocals', 'drums', 'recording');
		LOUD.recording = -22;
		const set = (start: Start, on?: 'voice' | 'instrument') =>
			withLevels(
				p,
				startLevels(
					p,
					start,
					loudOf(p),
					() => 0,
					(id) => (id === p.tracks[2].id ? on : undefined)
				)
			).tracks.map((t) => (t.mute ? 'muted' : t.level));

		it('of a voice counts it among the voices', () => {
			const [ai, drums, own] = set('voice', 'voice') as number[];
			expect(own).toBe(ai);
			expect(own).toBeGreaterThan(drums);
			expect(set('instrumental', 'voice')).toEqual(['muted', 0, 'muted']);
		});

		it('of an instrument counts it to the band', () => {
			const [ai, drums, own] = set('voice', 'instrument') as number[];
			expect(own).toBe(drums);
			expect(ai).toBeGreaterThan(own);
			expect(set('instrumental', 'instrument')).toEqual(['muted', 0, 0]);
		});

		it('nobody said anything about leaves it as it is', () => {
			expect(set('voice')[2]).toBe(0);
			expect(set('instrumental')).toEqual(['muted', 0, 0]);
			expect(unknownOf(p, all, () => undefined)).toEqual([p.tracks[2]]);
			expect(unknownOf(p, all, () => 'voice')).toEqual([]);
		});

		it('of a voice alone makes an instrumental possible', () => {
			const q = song('drums', 'recording');
			expect(whyNoStart(q, 'instrumental', all)).toBe('no-voice');
			const said = (id: string) => (id === q.tracks[1].id ? ('voice' as const) : undefined);
			expect(whyNoStart(q, 'instrumental', all, said)).toBeNull();
		});
	});

	it('makes all stems alike and together no louder', () => {
		const p = begin(song('vocals', 'drums', 'bass'), 'even');
		const levels = (['vocals', 'drums', 'bass'] as const).map((k) => after(p, k));
		expect(Math.max(...levels) - Math.min(...levels)).toBeLessThanOrEqual(0.5);
		expect(Math.abs(sum(levels)! - sum([-24, -18, -20])!)).toBeLessThan(0.3);
	});

	it('doesn’t blow up what is next to nothing', () => {
		expect(begin(song('drums', 'other'), 'even').tracks[1].level).toBe(6);
	});

	it('mutes the voice for an instrumental and lets the faders be', () => {
		const p = begin(change(song('vocals', 'drums'), 1, { level: -5, solo: true }), 'instrumental');
		expect(p.tracks.map((t) => [t.level, t.mute, t.solo])).toEqual([
			[0, true, false],
			[-5, false, false]
		]);
	});

	it('goes back to how it was made: parts made alone stay as loud as they were fitted', () => {
		const made = song('vocals', 'drums');
		const { clips } = made.tracks[1];
		const p = {
			...change(made, 1, {
				level: 4,
				pan: 1,
				mute: true,
				clips: clips.map((c) => ({ ...c, gain: 9 }))
			}),
			masterLevel: -7
		};
		const back = begin(p, 'made', () => -3);
		expect(back.masterLevel).toBe(0);
		expect(back.tracks[1]).toMatchObject({ level: 0, pan: 0, mute: false });
		expect(back.tracks[1].clips.map((c) => c.gain)).toEqual([-3, -3]);
	});

	it('says why there is nothing for it to do', () => {
		const p = song('vocals', 'drums');
		const why = (q: Project, sounds: (id: string) => boolean = all) =>
			(['voice', 'even', 'instrumental', 'made'] as const).map((s) => whyNoStart(q, s, sounds));
		expect(why(p)).toEqual([null, null, null, null]);
		expect(why(p, () => false)).toEqual(Array(4).fill('no-sound'));
		expect(why(song('drums', 'bass'))).toEqual(['no-voice', null, 'no-voice', null]);
		expect(why(song('vocals'))).toEqual(['one-stem', 'one-stem', null, null]);
	});
});
