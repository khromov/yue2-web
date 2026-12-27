import { beforeAll, describe, expect, it } from 'vitest';
import {
	hashSection,
	secondsPerBeat,
	sectionBeats,
	sectionStarts,
	type Clip,
	type Note,
	type Project,
	type Take
} from '../model';
import { totalBeats } from '../theory/spans';
import { bandJobs } from './band';
import { makeAll } from './test-make';
import {
	addSection,
	copySection,
	moveSection,
	newSection,
	removeSection,
	resizeSection,
	setMeter,
	setTempo,
	splitSection
} from './sections';
import { askedStarts, songOf } from './songs';
import { sectionStates, staleClips } from './stale';
import {
	activeTake,
	addTrack,
	chooseTake,
	correctFit,
	newClip,
	newTrack,
	placeMade,
	takeBeats,
	useSong
} from './takes';
import { dice, frozen, misplaced, SELECTION, testSection, testSong, testTools } from './test-tools';

const note = (start: number, length = 1, pitch = 60): Note => ({
	start,
	length,
	pitch,
	velocity: 0.8
});

/** Intro 1, verse 4, chorus 4 bars, with a band, and a recording and MIDI over the verse. */
let p: Project;
beforeAll(async () => {
	const song = testSong([
		testSection('intro', 1),
		testSection('verse', 4, { melody: [note(0, 2), note(7, 2, 62), note(9, 1, 64)] }),
		testSection('chorus', 4)
	]);
	const [made] = await makeAll(testTools(), bandJobs(song, SELECTION));
	const verse = song.sections[1];
	const take = (over: Partial<Take>): Take => ({
		id: crypto.randomUUID(),
		createdAt: 0,
		origin: { type: 'recording', latency: 0 },
		assetId: null,
		from: 0,
		fit: null,
		notes: [],
		madeFor: null,
		kept: false,
		...over
	});
	const recorded = take({ assetId: made.assets[0].id, from: 0.6 });
	const played = take({
		origin: { type: 'midi', name: '', instrument: 'piano' },
		notes: [note(0), note(9)]
	});
	const voice: Clip = {
		...newClip(verse, 6),
		start: 4,
		takes: [recorded],
		active: recorded.id,
		fadeIn: 0.1,
		fadeOut: 0.2
	};
	const loose: Clip = { ...newClip(verse, 3), sectionId: null, start: 5 };
	const keys: Clip = { ...newClip(verse, 16), takes: [played], active: played.id };
	let q = placeMade(song, made);
	q = addTrack(q, { ...newTrack('recording', ''), clips: [voice, loose] });
	q = addTrack(q, { ...newTrack('keys', ''), clips: [keys] });
	p = frozen(q);
});

const clipsOf = (q: Project, sectionId: string, kind = 'vocals') =>
	q.tracks.find((t) => t.kind === kind)!.clips.filter((c) => c.sectionId === sectionId);

/** What each clip plays, as the song's beat and when: the same before and after, if nothing moved. */
function heard(q: Project) {
	const starts = sectionStarts(q);
	return q.tracks.map((t) =>
		t.clips
			.map((c) => {
				const s = q.sections.findIndex((section) => section.id === c.sectionId);
				const at = c.sectionId === null ? c.start : starts[s] + c.start;
				const take = activeTake(c);
				return { at, end: at + c.length, zero: take && at - take.from / secondsPerBeat(q.tempo) };
			})
			.sort((a, b) => a.at - b.at)
	);
}

describe('adding, moving, removing', () => {
	it('puts a new section where it belongs, its clips empty', () => {
		const s = newSection('bridge', 2, p.meter, { lyrics: 'la' });
		expect(totalBeats(s.chords)).toBe(8);
		const q = addSection(p, s, 1);
		expect(q.sections.map((x) => x.kind)).toEqual(['intro', 'bridge', 'verse', 'chorus']);
		expect(addSection(p, s).sections[3]).toBe(s);
		expect(q.tracks).toBe(p.tracks);
	});

	it('moves a section with its clips, and leaves alone what has no section', () => {
		const [, verse, chorus] = p.sections;
		const q = moveSection(p, chorus.id, 0);
		expect(q.sections.map((s) => s.kind)).toEqual(['chorus', 'intro', 'verse']);
		expect(sectionStarts(q)).toEqual([0, 16, 20, 36]);
		expect(clipsOf(q, verse.id)).toEqual(clipsOf(p, verse.id));
		expect(moveSection(p, chorus.id, 9)).toBe(p);
		expect(moveSection(p, 'nobody', 0)).toBe(p);
	});

	it('takes a removed section’s clips with it', () => {
		const verse = p.sections[1].id;
		const q = removeSection(p, verse);
		expect(misplaced(q)).toEqual([]);
		expect(q.tracks.find((t) => t.kind === 'recording')!.clips.map((c) => c.sectionId)).toEqual([
			null
		]);
	});

	it('copies a section with everything on it, under new names', () => {
		const verse = p.sections[1];
		const q = frozen(copySection(p, verse.id));
		const copy = q.sections[2];
		expect({ ...copy, id: '' }).toEqual({ ...verse, id: '' });
		expect(copy.chords).not.toBe(verse.chords);
		expect(misplaced(q)).toEqual([]);
		for (const kind of ['vocals', 'recording', 'keys']) {
			const [was, is] = [verse.id, copy.id].map((id) => clipsOf(q, id, kind)[0]);
			expect(activeTake(is)).toMatchObject({
				assetId: activeTake(was)!.assetId,
				from: activeTake(was)!.from
			});
			expect([is.start, is.length]).toEqual([was.start, was.length]);
		}
		// it plays the same music, made for the same thing
		expect(staleClips(q)).toEqual([]);
	});
});

describe('resizing', () => {
	it('cuts the chords, the tune and the clips', () => {
		const verse = p.sections[1].id;
		const q = resizeSection(p, verse, 2);
		expect(q.sections[1].chords).toEqual(p.sections[1].chords.slice(0, 2));
		// the note that was held past the new end stops there
		expect(q.sections[1].melody.map((n) => [n.start, n.length])).toEqual([
			[0, 2],
			[7, 1]
		]);
		expect(clipsOf(q, verse)[0].length).toBe(8);
		expect(clipsOf(q, verse, 'recording')[0]).toMatchObject({ start: 4, length: 4 });
		expect(
			resizeSection(p, verse, 1).tracks.find((t) => t.kind === 'recording')!.clips
		).toHaveLength(1);
	});

	it('plays the chords over again, and clips as far as they have music', () => {
		const verse = p.sections[1].id;
		const q = resizeSection(p, verse, 6);
		expect(q.sections[1].chords.map((c) => c.chord)).toEqual(
			[...p.sections[1].chords, ...p.sections[1].chords.slice(0, 2)].map((c) => c.chord)
		);
		// what follows in the sound is the chorus
		expect(clipsOf(q, verse)[0].length).toBe(16);
		// notes can go on as long as they like
		expect(clipsOf(q, verse, 'keys')[0].length).toBe(24);
	});

	it('gives back what it took when it is as long as before', () => {
		const verse = p.sections[1].id;
		const q = resizeSection(resizeSection(p, verse, 2), verse, 4);
		expect(clipsOf(q, verse)).toEqual(clipsOf(p, verse));
		// but a clip the person made shorter stays short
		const cut = {
			...p,
			tracks: p.tracks.map((t) => ({
				...t,
				clips: t.clips.map((c) => (c.sectionId === verse ? { ...c, length: 3 } : c))
			}))
		};
		expect(clipsOf(resizeSection(cut, verse, 8), verse)[0].length).toBe(3);
	});
});

describe('splitting', () => {
	it('changes nothing that is heard, and nothing goes out of date', () => {
		const verse = p.sections[1].id;
		const q = frozen(splitSection(p, verse, 2));
		expect(q.sections.map((s) => [s.kind, s.bars])).toEqual([
			['intro', 1],
			['verse', 2],
			['verse', 2],
			['chorus', 4]
		]);
		const [a, b] = q.sections.slice(1);
		expect([...a.chords, ...b.chords]).toEqual(p.sections[1].chords);
		expect([a.lyrics, b.lyrics]).toEqual([
			'verse line 1\nverse line 2',
			'verse line 3\nverse line 4'
		]);
		expect(a.melody.map((n) => n.start)).toEqual([0, 7]);
		expect(b.melody.map((n) => n.start)).toEqual([1]);
		expect(misplaced(q)).toEqual([]);
		expect(staleClips(q)).toEqual([]);
		expect(clipsOf(q, a.id)[0].takes[0].madeFor).toBe(hashSection(q, a));
		expect(clipsOf(q, b.id)[0].takes[0].madeFor).toBe(hashSection(q, b));
		// end to end, with the zero of every take where it was
		for (const [i, before] of heard(p).entries()) {
			const after = heard(q)[i];
			for (const c of before) {
				const parts = after.filter(
					(x) =>
						x.at >= c.at - 1e-9 && x.end <= c.end + 1e-9 && (x.zero === null) === (c.zero === null)
				);
				expect(parts.reduce((sum, x) => sum + x.end - x.at, 0)).toBeCloseTo(c.end - c.at);
				for (const x of parts) if (c.zero !== null) expect(x.zero).toBeCloseTo(c.zero);
			}
		}
		// fades stay at the ends of what was one clip
		const [left] = clipsOf(q, a.id, 'recording');
		const [right] = clipsOf(q, b.id, 'recording');
		expect([left.fadeIn, left.fadeOut, right.fadeIn, right.fadeOut]).toEqual([0.1, 0, 0, 0.2]);
	});

	it('cuts a note of the tune that is held over it, and nothing is out of date for that', () => {
		const [intro, verse, chorus] = p.sections;
		const melody = [note(0), note(7, 2, 64), note(9, 1, 65)];
		const sung = { ...verse, melody };
		const [song] = p.songs;
		const tuned = copySection(
			{
				...p,
				sections: [intro, sung, chorus],
				songs: [{ ...song, sections: [intro, sung, chorus] }]
			},
			verse.id
		);
		const q = splitSection(frozen(tuned), verse.id, 2);
		const [, a, b, copy] = q.sections;
		expect([a, b].map((s) => s.melody.map((n) => [n.start, n.length]))).toEqual([
			[
				[0, 1],
				[7, 1]
			],
			[[1, 1]]
		]);
		// each half and the copy, which is whole, still have the tune their music was made to
		for (const s of [a, b, copy]) {
			const sections = q.sections.map((x) => (x === s ? { ...x, lyrics: 'other words' } : x));
			const reasons = staleClips({ ...q, sections }).flatMap((c) => c.reasons);
			expect(reasons).toEqual(['lyrics']);
		}
	});

	it('leaves a copy of it all its music', async () => {
		const verse = p.sections[1].id;
		const [again] = await makeAll(testTools(), bandJobs(p, SELECTION));
		const twice = copySection(placeMade(p, again), verse);
		const copy = twice.sections[2].id;
		const q = frozen(splitSection(twice, verse, 2));
		const lengths = (r: Project) => clipsOf(r, copy).map((c) => c.length);
		const clip = clipsOf(q, copy)[0];
		expect(lengths(chooseTake(q, clip.id, clip.takes[1].id))).toEqual([16]);
		expect(lengths(useSong(q, again.song.id))).toEqual([16]);
		expect(lengths(resizeSection(q, copy, 5))).toEqual([16]);
		expect(sectionStates(resizeSection(q, copy, 5))[3]).toMatchObject({ open: 0 });
		// the halves have their own music, and the rest of the verse's when they are drawn out over it
		const long = resizeSection(q, verse, 6);
		expect([clipsOf(q, verse)[0].length, clipsOf(long, verse)[0].length]).toEqual([8, 16]);
	});

	it('strikes a MIDI note again that is held over the cut', () => {
		const [, verse] = p.sections;
		const at = (r: Project, id: string) => clipsOf(r, id, 'keys')[0].takes[0];
		const played: Project = {
			...p,
			tracks: p.tracks.map((t) =>
				t.kind !== 'keys'
					? t
					: {
							...t,
							clips: t.clips.map((c) => ({
								...c,
								start: 2,
								length: 14,
								takes: c.takes.map((take) => ({
									...take,
									// a beat of it is cut off in front
									from: 0.6,
									notes: [
										// begins before the clip, and so is never heard
										note(0.5, 12),
										note(3, 9, 62),
										// off a little late: it was meant to end at the bar
										note(6, 1.1, 64),
										note(7, 1, 65)
									]
								}))
							}))
						}
			)
		};
		// the cut is beat 8, 6 into the clip and 7 into the take
		const q = splitSection(played, verse.id, 2);
		expect(at(q, verse.id).notes).toEqual(at(played, verse.id).notes);
		const later = at(q, q.sections[2].id);
		expect(later.from).toBeCloseTo(7 * 0.6);
		expect(later.notes.map((n) => [n.start, n.length, n.pitch])).toEqual([
			[0.5, 12, 60],
			[expect.closeTo(7), expect.closeTo(5), 62],
			[6, 1.1, 64],
			[7, 1, 65]
		]);
	});

	it('but not for the little of it that the clip has after the cut', () => {
		const { id } = p.sections[1];
		const held = note(3, 9);
		const played: Project = {
			...p,
			tracks: p.tracks.map((t) => ({
				...t,
				clips: t.clips.map((c) => ({
					...c,
					start: 2,
					length: 6.2,
					takes: c.takes.map((take) => ({ ...take, from: 0, notes: [held] }))
				}))
			}))
		};
		const q = splitSection(played, id, 2);
		const [later] = clipsOf(q, q.sections[2].id, 'keys');
		expect(later.length).toBeCloseTo(0.2);
		expect(later.takes[0].notes).toEqual([held]);
	});

	it('is for whole bars inside it', () => {
		const verse = p.sections[1].id;
		for (const bar of [0, 4, 1.5, -1]) expect(splitSection(p, verse, bar)).toBe(p);
	});
});

describe('the tempo', () => {
	it('keeps every take on the beat it was on', () => {
		const q = frozen(setTempo(p, 125));
		for (const [i, track] of p.tracks.entries())
			for (const [j, clip] of track.clips.entries())
				for (const [k, was] of clip.takes.entries()) {
					const is = q.tracks[i].clips[j].takes[k];
					const place = (t: Take, tempo: number) =>
						(t.fit?.offset ?? 0) +
						t.from * (t.fit?.rate ?? 1) +
						3 * secondsPerBeat(tempo) * (t.fit?.rate ?? 1);
					// three beats into the clip it is at the same place of the sound
					if (is.assetId) expect(place(is, 125)).toBeCloseTo(place(was, 100), 9);
					else expect(is.from).toBe(0);
				}
		expect(q.songs[0].fit.rate).toBeCloseTo(1.25);
		expect(setTempo(p, 0)).toBe(p);
		expect(setTempo(p, 100)).toBe(p);
	});

	it('and back again is as if nothing had been', () => {
		const q = setTempo(setTempo(p, 87), 100);
		const recording = q.tracks.find((t) => t.kind === 'recording')!.clips[0].takes[0];
		expect(recording.fit).toBeNull();
		expect(recording.from).toBeCloseTo(0.6);
	});
});

it('can put a song right by hand after it was in another tempo', () => {
	const { id } = p.songs[0];
	const exact = correctFit(p, id, { offset: 0, rate: 1 });
	const there = setTempo(setTempo(exact, 125), 100);
	const fixed = correctFit(there, id, { offset: 0.1, rate: 1.01 });
	for (const { fit } of fixed.tracks[0].clips.flatMap((c) => c.takes)) {
		expect(fit!.offset).toBeCloseTo(0.1);
		expect(fit!.rate).toBeCloseTo(1.01);
	}
});

describe('the meter', () => {
	it('keeps the bars and their chords, and the clips inside', () => {
		const q = setMeter(p, { beats: 3, unit: 4 });
		expect(q.sections.map((s) => s.bars)).toEqual([1, 4, 4]);
		expect(q.sections[1].chords.map((c) => c.beats)).toEqual([3, 3, 3, 3]);
		expect(misplaced(q)).toEqual([]);
		const wide = setMeter(p, { beats: 5, unit: 4 });
		expect(wide.sections.map((s) => totalBeats(s.chords))).toEqual([5, 20, 20]);
	});

	it('keeps the tune on the bars it was written to', () => {
		const tune = [
			note(0),
			note(3), // the fourth beat of a bar
			note(4, 4),
			note(9, 1.5),
			note(10.5, 3.5), // over the bar line
			note(14, 3) // over the end
		];
		const q = { ...p, sections: p.sections.map((s) => ({ ...s, melody: tune })) };
		const lines = (beats: number) =>
			setMeter(q, { beats, unit: 4 }).sections[1].melody.map((n) => [n.start, n.length]);
		// a bar of three has no fourth beat, for notes as for chords
		expect(lines(3)).toEqual([
			[0, 1],
			[3, 3],
			[7, 1.5],
			[8.5, 2.5],
			[11, 2]
		]);
		expect(lines(5)).toEqual([
			[0, 1],
			[3, 2],
			[5, 5],
			[11, 1.5],
			[12.5, 4.5],
			[17, 4]
		]);
		// what followed on closely still does
		const scale = Array.from({ length: 16 }, (_, i) => note(i));
		const [, wide] = setMeter(
			{ ...q, sections: q.sections.map((s) => ({ ...s, melody: scale })) },
			{
				beats: 5,
				unit: 4
			}
		).sections;
		for (const [i, n] of wide.melody.entries())
			expect(n.start + n.length).toBe(wide.melody[i + 1]?.start ?? 20);
	});
});

describe('any row of changes', () => {
	it('leaves clips in their sections, and none with music of the next one', () => {
		for (let round = 0; round < 150; round++) {
			const random = dice(round + 1);
			const pick = (n: number) => Math.floor(random() * n);
			let q = p;
			const done: string[] = [];
			for (let step = 0; step < 25; step++) {
				const n = q.sections.length;
				const { id, bars } = q.sections[pick(n)];
				const change = pick(8);
				done.push(`${change}`);
				if (change === 0)
					q = addSection(q, newSection('bridge', 1 + pick(8), q.meter), pick(n + 1));
				else if (change === 1) q = copySection(q, id, pick(n + 1));
				else if (change === 2) q = moveSection(q, id, pick(n));
				else if (change === 3 && n > 2) q = removeSection(q, id);
				else if (change === 4) q = resizeSection(q, id, 1 + pick(8));
				else if (change === 5) q = splitSection(q, id, pick(bars + 1));
				else if (change === 6) q = setTempo(q, 60 + pick(120));
				else q = setMeter(q, { beats: 2 + pick(5), unit: random() < 0.3 ? 8 : 4 });
				frozen(q);
				expect({ done, wrong: misplaced(q) }).toEqual({ done, wrong: [] });
			}
			for (const s of q.sections)
				expect(totalBeats(s.chords)).toBeCloseTo(sectionBeats(s, q.meter));
			for (const clip of q.tracks.flatMap((t) => t.clips)) {
				const take = activeTake(clip);
				const song = take && songOf(q.songs, take);
				if (!take || !song) continue;
				// from its first beat to its last it is within one section the model was asked for
				const from = take.from / secondsPerBeat(q.tempo);
				const starts = askedStarts(song, q.meter);
				const index = starts.findLastIndex((x) => x <= from + 1e-6);
				expect(from + clip.length).toBeLessThanOrEqual(starts[index + 1] + 1e-6);
				// and as nobody made it shorter, it has all of it there is
				const section = q.sections.find((s) => s.id === clip.sectionId)!;
				const room = sectionBeats(section, q.meter) - clip.start;
				expect(clip.length).toBeCloseTo(Math.min(room, takeBeats(q, clip, take)));
			}
		}
	}, 60_000);
});
