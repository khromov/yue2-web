import { describe, expect, it } from 'vitest';
import { clipStart, type Note, type Project } from '../model';
import { planProject } from '../audio/plan';
import { asset, clip, take, track } from '../audio/test-project';
import { moveSection, removeSection, resizeSection, splitSection } from '../make/sections';
import { frozen, testSection, testSong } from '../make/test-tools';
import * as edits from './edits';

const note = (start: number, length = 1, pitch = 60): Note => ({
	start,
	length,
	pitch,
	velocity: 0.8
});

/** Verse and chorus, 4 bars each, at 100: a beat is 0.6 s. A recording lies over bars 3 to 6. */
function rig() {
	const sound = asset([new Float32Array(48000 * 20)]);
	const [verse, chorus] = [testSection('verse', 4), testSection('chorus', 4)];
	const recorded = take(sound.id, 1.5, { origin: { type: 'recording', latency: 0.02 } });
	const line = take(null, 0, {
		origin: { type: 'midi', name: '', instrument: 'bass' },
		notes: [note(0, 1, 40), note(6, 1, 43)]
	});
	const over = clip(8, 16, recorded);
	const bass = clip(0, 16, line, { sectionId: verse.id });
	const p = frozen(
		testSong([verse, chorus], {
			assets: [sound],
			tracks: [
				track([over], { kind: 'recording' }),
				track([bass], { kind: 'bass' }),
				track([], { kind: 'drums' })
			]
		})
	);
	return { p, verse, chorus, over, bass, recorded, line, sound };
}

/** Seconds into its sound that a clip plays at a beat of the song. */
function heardAt(p: Project, clipId: string, beat: number): number {
	const { clip: c } = edits.findClip(p, clipId)!;
	const t = c.takes.find((x) => x.id === c.active)!;
	return t.from + (beat - clipStart(p, c)!) * 0.6;
}

describe('a tag that is heard more', () => {
	const { p } = rig();
	const styled = (style: string) => edits.setStyle(p, style);
	const strengths = (q: Project) => q.strongTags?.map((s) => `${s.tag} ${s.weight}`);

	it('has two strengths and none, and nothing changes where there is nothing to', () => {
		const q = styled('Pop, Saxophone, drums');
		const more = edits.setTagStrength(q, 'Saxophone', 1);
		expect(strengths(more)).toEqual(['saxophone 1']);
		expect(edits.setTagStrength(more, 'saxophone ', 1)).toBe(more);
		const two = edits.setTagStrength(edits.setTagStrength(more, 'drums', 1), 'SAXOPHONE', 2);
		expect(strengths(two)).toEqual(['saxophone 2', 'drums 1']);
		expect(strengths(edits.setTagStrength(two, 'saxophone', 0))).toEqual(['drums 1']);
		expect(edits.setTagStrength(q, 'drums', 0)).toBe(q);
		expect(edits.setTagStrength(q, 'fiddle', 1)).toBe(q);
	});

	it('is one of three at most', () => {
		const three = ['a', 'b', 'c'].reduce(
			(q, t) => edits.setTagStrength(q, t, 1),
			styled('a, b, c, d')
		);
		expect(edits.setTagStrength(three, 'd', 1)).toBe(three);
		expect(strengths(edits.setTagStrength(three, 'c', 2))).toEqual(['a 1', 'b 1', 'c 2']);
		const other = edits.setTagStrength(edits.setTagStrength(three, 'a', 0), 'd', 2);
		expect(strengths(other)).toEqual(['b 1', 'c 1', 'd 2']);
	});

	it('takes its strength along when it leaves the line', () => {
		const q = edits.setTagStrength(styled('pop, saxophone'), 'saxophone', 2);
		expect(strengths(edits.setStyle(q, 'SAXOPHONE, jazz'))).toEqual(['saxophone 2']);
		const gone = edits.setStyle(q, 'pop, sax');
		expect(gone).not.toHaveProperty('strongTags');
		expect(edits.setStyle(gone, 'pop, saxophone')).not.toHaveProperty('strongTags');
		expect(edits.setStyle(q, q.style)).toBe(q);
	});
});

describe('the song in another key', () => {
	it('moves chords, tunes and MIDI the short way, and nothing that has a sound', () => {
		const { p, verse, line } = rig();
		const sung = edits.setMelody(p, verse.id, [note(0, 1, 69)]);
		const up = edits.transposeSong(sung, 'Cm');
		expect(up.key).toBe('Cm');
		expect(up.sections[0].chords.map((c) => c.chord)).toEqual(
			// Am to Cm: a minor third up
			sung.sections[0].chords.map(
				(c) => ({ Am: 'Cm', F: 'Ab', C: 'Eb', G: 'Bb', Dm: 'Fm', E: 'G' })[c.chord]
			)
		);
		expect(up.sections[0].melody[0].pitch).toBe(72);
		expect(edits.findTake(up, line.id)!.take.notes.map((n) => n.pitch)).toEqual([43, 46]);
		// up a third is nearer than down a sixth; from Am to F#m it is down
		const down = edits.transposeSong(sung, 'F#m');
		expect(down.sections[0].melody[0].pitch).toBe(66);
		expect(up.tracks[0]).toBe(sung.tracks[0]);
	});

	it('comes back to where it was', () => {
		const { p } = rig();
		const there = edits.transposeSong(p, 'Ebm');
		expect(edits.transposeSong(there, 'Am')).toEqual(p);
	});

	it('moves nothing from a key to its relative, and by its relative from minor to major', () => {
		const { p } = rig();
		expect(edits.transposeSong(p, 'C')).toEqual({ ...p, key: 'C' });
		const d = edits.transposeSong(p, 'D');
		expect(d.sections[0].chords).toEqual(edits.transposeSong(p, 'Bm').sections[0].chords);
		expect(edits.setKey(p, 'D').sections).toBe(p.sections);
	});

	it('leaves the drums’ notes alone: they are no pitches', () => {
		const { p } = rig();
		const hit = take(null, 0, {
			origin: { type: 'midi', name: '', instrument: 'drums' },
			notes: [note(0, 1, 36)]
		});
		const drums = { ...p, tracks: [track([clip(0, 4, hit)], { kind: 'drums' })] };
		expect(edits.transposeSong(drums, 'Bm').tracks[0]).toBe(drums.tracks[0]);
	});
});

describe('clips', () => {
	it('belong to the section they lie in whole, and to none when they lie over two', () => {
		const { p, over, chorus } = rig();
		const inside = edits.moveClip(p, over.id, 16);
		expect(edits.findClip(inside, over.id)!.clip).toMatchObject({ sectionId: chorus.id, start: 0 });
		const across = edits.moveClip(inside, over.id, 4);
		expect(edits.findClip(across, over.id)!.clip).toMatchObject({ sectionId: null, start: 4 });
		expect(edits.moveClip(p, over.id, 8)).toBe(p);
	});

	it('go to another track with all their takes', () => {
		const { p, over } = rig();
		const moved = edits.moveClip(p, over.id, 0, p.tracks[2].id);
		expect(moved.tracks.map((t) => t.clips.length)).toEqual([0, 1, 1]);
		expect(edits.findClip(moved, over.id)!.clip.takes).toBe(over.takes);
	});

	it('are trimmed and split with their sound staying where it is', () => {
		const { p, over } = rig();
		const was = [10, 12, 20].map((beat) => heardAt(p, over.id, beat));
		const trimmed = edits.trimClip(p, over.id, 10, 22);
		expect([10, 12, 20].map((beat) => heardAt(trimmed, over.id, beat))).toEqual(
			was.map((s) => expect.closeTo(s, 9) as number)
		);
		const split = edits.splitClip(p, over.id, 12);
		const parts = split.tracks[0].clips;
		expect(parts.map((c) => c.length)).toEqual([4, 12]);
		expect(heardAt(split, parts[1].id, 20)).toBeCloseTo(was[2], 9);
		expect(parts[1].takes[0].id).not.toBe(parts[0].takes[0].id);
		expect(parts[1].active).toBe(parts[1].takes[0].id);
		// too short to be seen or heard
		expect(edits.splitClip(p, over.id, 8.1)).toBe(p);
		expect(edits.trimClip(p, over.id, 10, 10.1)).toBe(p);
	});

	it('stay with their section when only their ends are moved', () => {
		const { p, verse, chorus, over } = rig();
		const inVerse = edits.moveClip(p, over.id, 0);
		// a beat longer than the verse, as somebody does to let a word ring on
		const longer = edits.trimClip(inVerse, over.id, 0, 17);
		const at = (q: Project) => edits.findClip(q, over.id)?.clip;
		expect(at(longer)).toMatchObject({ sectionId: verse.id, start: 0, length: 17 });
		// its section with fewer bars, and with more again: it reaches over the end as before
		const smaller = resizeSection(longer, verse.id, 3);
		expect(at(smaller)).toMatchObject({ sectionId: verse.id, length: 13 });
		expect(at(resizeSection(smaller, verse.id, 4))).toMatchObject({ length: 17 });
		const moved = moveSection(longer, verse.id, 1);
		expect(clipStart(moved, at(moved)!)).toBe(16);
		expect(at(removeSection(longer, verse.id))).toBeUndefined();
		// its start a beat before the section it belongs to
		const early = edits.trimClip(edits.moveClip(p, over.id, 16), over.id, 15, 32);
		expect(at(early)).toMatchObject({ sectionId: chorus.id, start: -1, length: 17 });
		expect(heardAt(early, over.id, 16)).toBeCloseTo(1.5, 9);
		// first in the song that beat has no place, and nothing is planned there
		const first = moveSection(early, chorus.id, 0);
		expect(planProject(first).sources[0]).toMatchObject({ clipId: over.id, at: 0 });
	});

	it('leave their section when nothing of them is left in it', () => {
		const { p, verse, chorus, over } = rig();
		const longer = edits.trimClip(edits.moveClip(p, over.id, 0), over.id, 0, 24);
		expect(edits.findClip(longer, over.id)!.clip.sectionId).toBe(verse.id);
		const later = edits.trimClip(longer, over.id, 16, 24);
		expect(edits.findClip(later, over.id)!.clip).toMatchObject({ sectionId: chorus.id, start: 0 });
	});

	it('over several sections become one for each', () => {
		const { p, over, verse, chorus } = rig();
		const cut = edits.cutAtSections(p, over.id);
		expect(
			cut.tracks[0].clips.map((c) => [c.sectionId, c.start, c.length, heardAt(cut, c.id, 0)])
		).toEqual([
			[verse.id, 8, 8, expect.closeTo(1.5 - 8 * 0.6, 9)],
			[chorus.id, 0, 8, expect.closeTo(1.5 - 8 * 0.6, 9)]
		]);
	});
});

describe('a MIDI note that is held over a cut', () => {
	it('goes on in the clip after it, struck again', () => {
		const { p, bass, verse } = rig();
		const line = [note(2, 4, 40), note(3, 0.5, 47), note(3, 1.1, 48), note(5, 9, 43)];
		const q = edits.setNotes(p, bass.takes[0].id, line);
		const played = (r: Project) =>
			planProject(r)
				.sources.flatMap((s) => (s.type === 'notes' ? s.notes : []))
				.map((n) => [n.pitch, n.at / 28800, n.frames / 28800])
				.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
		const parts = [
			[40, 2, 2],
			[47, 3, 0.5],
			// a finger that is lifted late is no note of the next clip
			[48, 3, 1],
			[40, 4, 2],
			[43, 5, 9]
		];
		const cut = edits.splitClip(q, bass.id, 4);
		expect(played(cut)).toEqual(parts);
		// as a section cut there has it, and once more in the second half
		expect(played(splitSection(q, verse.id, 1))).toEqual(parts);
		const [, right] = cut.tracks[1].clips;
		expect(played(edits.splitClip(cut, right.id, 8)).slice(-2)).toEqual([
			[43, 5, 3],
			[43, 8, 6]
		]);
	});
});

describe('takes', () => {
	it('that go leave the one before them playing, and the last one takes the clip along', () => {
		const { p, over, recorded, sound } = rig();
		const more = [take(sound.id), take(sound.id)];
		const three = {
			...p,
			tracks: [
				{ ...p.tracks[0], clips: [{ ...over, takes: [recorded, ...more], active: more[1].id }] }
			]
		};
		const active = (q: Project) => edits.findClip(q, over.id)?.clip.active;
		const two = edits.removeTake(three, more[1].id);
		expect(active(two)).toBe(more[0].id);
		expect(active(edits.removeTake(two, recorded.id))).toBe(more[0].id);
		expect(edits.removeTake(p, recorded.id).tracks[0].clips).toEqual([]);
	});

	it('of an import come into the song’s time without moving what is heard at the clip’s start', () => {
		const { p, over, recorded, sound } = rig();
		// played at 80 with its first beat at 0.5 s, in a song at 100
		const fit = { offset: 0.5, rate: 100 / 80, confidence: 1 };
		const fitted = edits.fitSound(p, sound.id, fit);
		const t = edits.findTake(fitted, recorded.id)!.take;
		expect(t.fit!.offset + t.from * t.fit!.rate).toBeCloseTo(recorded.from, 9);
		const back = edits.fitSound(fitted, sound.id, null);
		expect(edits.findTake(back, recorded.id)!.take.from).toBeCloseTo(recorded.from, 9);
		expect(edits.findClip(back, over.id)!.clip.length).toBe(16);
	});

	it('that are fitted again take the notes found in them along', () => {
		const { p, recorded, sound } = rig();
		const q = edits.setNotes(p, recorded.id, [note(4, 2, 69), note(7, 0.5, 71)]);
		/** Where in the sound as recorded its notes begin and end. */
		const heard = (r: Project) => {
			const t = edits.findTake(r, recorded.id)!.take;
			const { offset, rate } = t.fit ?? { offset: 0, rate: 1 };
			return t.notes.flatMap((n) =>
				[n.start, n.start + n.length].map((beat) => offset + beat * 0.6 * rate)
			);
		};
		const was = [2.4, 3.6, 4.2, 4.5].map((s) => expect.closeTo(s, 9) as number);
		expect(heard(q)).toEqual(was);
		const fitted = edits.fitSound(q, sound.id, { offset: 0.5, rate: 1.25, confidence: 1 });
		expect(heard(fitted)).toEqual(was);
		const again = edits.fitSound(fitted, sound.id, { offset: -0.2, rate: 0.9, confidence: 1 });
		expect(heard(again)).toEqual(was);
		expect(heard(edits.fitSound(again, sound.id, null))).toEqual(was);
	});

	it('of an import that had all of its file have it at the new speed too', () => {
		const { p, verse } = rig();
		// 4 s at 120 a minute are 8 beats; at 100 it takes them for 6.67
		const loop = asset([new Float32Array(4 * 48000)]);
		const t = take(loop.id);
		const c = clip(12, (4 * 100) / 60, t, { sectionId: null });
		const q = { ...p, assets: [loop], tracks: [track([c])] };
		const fit = { offset: 0, rate: 100 / 120, confidence: 1 };
		const fitted = edits.findClip(edits.fitSound(q, loop.id, fit), c.id)!.clip;
		expect([fitted.start, fitted.length]).toEqual([12, expect.closeTo(8, 9)]);
		// four beats of it before the first one: they go, and the rest moves up to the clip's start
		const later = edits.fitSound(q, loop.id, { ...fit, offset: 2 });
		const moved = edits.findClip(edits.startAtBeat(later, t.id), c.id)!.clip;
		expect(moved).toMatchObject({ sectionId: verse.id, start: 12, takes: [{ from: 0 }] });
		expect(moved.length).toBeCloseTo(4, 9);
	});
});

describe('numbers', () => {
	it('stay within what a fader has, and an edit that changes nothing is none', () => {
		const { p } = rig();
		const id = p.tracks[0].id;
		expect(edits.setTrack(p, id, { level: 90, pan: -3 }).tracks[0]).toMatchObject({
			level: 6,
			pan: -1
		});
		expect(edits.setTrack(p, id, { level: Number.NaN }).tracks[0].level).toBe(-60);
		expect(edits.setTrack(p, id, { level: 0 })).toBe(p);
		expect(edits.setSongStrength(p, { style: 40, lyrics: -1 }).strength).toEqual({
			style: 4,
			lyrics: 0
		});
		expect(edits.setSongStrength(p, p.strength)).toBe(p);
	});
});

it('puts a chord on some beats and leaves the others', () => {
	const { p, verse } = rig();
	const next = edits.setChordAt(p, verse.id, 2, 4, 'E7').sections[0].chords;
	expect(next.slice(0, 2)).toEqual([
		{ chord: verse.chords[0].chord, beats: 2 },
		{ chord: 'E7', beats: 2 }
	]);
	expect(next.reduce((sum, c) => sum + c.beats, 0)).toBe(16);
	// past the section's end there is nothing
	expect(edits.setChordAt(p, verse.id, 16, 20, 'E7')).toBe(p);
});

it('forgets a song with everything made from it', () => {
	const { p, over } = rig();
	const song = { id: 's1' } as Project['songs'][number];
	const from = take(p.assets[0].id, 0, { origin: { type: 'split', songId: 's1' } });
	const both = { ...over, takes: [...over.takes, from], active: from.id };
	const q = { ...p, songs: [song], tracks: [{ ...p.tracks[0], clips: [both] }, p.tracks[1]] };
	expect(edits.looseSongs(q)).toEqual([]);
	const without = edits.removeSong(q, 's1');
	expect(without.songs).toEqual([]);
	expect(edits.findClip(without, over.id)!.clip.takes).toEqual(over.takes);
	expect(edits.looseSongs({ ...without, songs: [song] })).toEqual([song]);
});
