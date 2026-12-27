import { describe, expect, it } from 'vitest';
import { hashSection, secondsPerBeat, type Clip, type Project, type StemKind } from '../model';
import { bandJobs } from './band';
import { make, splitStems, unsplit } from './run';
import { resizeSection, splitSection } from './sections';
import { RUACH_SEMANTIC } from '../../yue2/request';
import { madeBefore } from './band';
import { soloJobs } from './solo';
import { makeAll, makeSolos } from './test-make';
import { sectionStates, staleClips } from './stale';
import {
	activeTake,
	addTrack,
	chooseTake,
	correctFit,
	newClip,
	newTrack,
	placeMade,
	refill,
	sameIds,
	soloStyle,
	songToHear,
	useSong
} from './takes';
import { frozen, misplaced, SELECTION, testSection, testSong, testTools } from './test-tools';

const project = () => frozen(testSong([testSection('verse', 2), testSection('chorus', 2)]));
const kinds = (p: Project) => p.tracks.map((t) => t.kind);

describe('tracks', () => {
	it('go in the order of their kinds, behind their own', () => {
		let p: Project = project();
		for (const kind of ['other', 'vocals', 'bass', 'drums', 'vocals'] as StemKind[])
			p = addTrack(p, newTrack(kind, '', kind));
		expect(kinds(p)).toEqual(['vocals', 'vocals', 'drums', 'bass', 'other']);
	});

	it('take the words for their instrument from the song’s style', () => {
		const style = 'Instrumental, drum and bass, warm male vocal, upright bass, grand piano, 90 BPM';
		expect(soloStyle('vocals', style)).toBe('warm male a cappella vocal, no accompaniment');
		expect(soloStyle('bass', style)).toBe('solo upright bass');
		expect(soloStyle('bass', 'drum and bass')).toBe('solo electric bass');
		expect(soloStyle('piano', style)).toBe('solo grand piano');
		expect(soloStyle('guitar', 'bass guitar, acoustic guitar')).toBe('solo acoustic guitar');
		expect(soloStyle('keys', 'synth-pop, synth bass')).toBe('solo synthesizer');
		expect(soloStyle('drums', style)).toBe('solo drum kit, drums only');
	});

	it('take no words from a tag that rules their instrument out', () => {
		for (const none of ['ambient, no vocals', 'no voice, piano', 'non-vocal', 'vocal-free, folk'])
			expect(soloStyle('vocals', none)).toBe('a cappella vocal, no accompaniment');
		expect(soloStyle('vocals', 'no backing vocals, airy female voice')).toBe(
			'airy female a cappella voice, no accompaniment'
		);
		expect(soloStyle('vocals', 'male vocal with no vibrato')).toBe(
			'male a cappella vocal with no vibrato, no accompaniment'
		);
		expect(soloStyle('piano', 'without piano, felt piano')).toBe('solo felt piano');
		expect(soloStyle('guitar', 'no guitars')).toBe('solo electric guitar');
	});
});

describe('the length of a clip', () => {
	it('is full again when it was, and stays short when the person made it so', () => {
		expect(refill(8, 8, 16)).toBe(16);
		expect(refill(8, 8, 4)).toBe(4);
		expect(refill(3, 8, 16)).toBe(3);
		expect(refill(6, 8, 4)).toBe(4);
		expect(refill(6, 8, 0)).toBe(6);
	});

	it('follows the take that is chosen', async () => {
		const tools = testTools();
		const p = project();
		const [short] = await makeAll(tools, bandJobs(p, SELECTION));
		const verse = p.sections[0].id;
		// twice as long now: the old take has half of it
		const longer = resizeSection(placeMade(p, short), verse, 4);
		const clip = (q: Project) => q.tracks[0].clips.find((c) => c.sectionId === verse)!;
		expect(clip(longer).length).toBe(8);
		const [long] = await makeAll(
			tools,
			bandJobs(longer, SELECTION, { run: { first: 0, last: 0 } })
		);
		const both = placeMade(longer, long);
		expect(clip(both).length).toBe(8);
		const chosen = chooseTake(both, clip(both).id, clip(both).takes[1].id);
		expect(clip(chosen).length).toBe(16);
		const back = chooseTake(chosen, clip(both).id, clip(both).takes[0].id);
		expect(clip(back).length).toBe(8);
		expect(chooseTake(both, clip(both).id, 'no such take')).toEqual(both);
		expect(activeTake(clip(chooseTake(both, clip(both).id, null)))).toBeNull();
	});

	it('is not kept to that of a shorter take by a silence between the two', async () => {
		const tools = testTools();
		const p = project();
		const verse = p.sections[0].id;
		const [short] = await makeAll(tools, bandJobs(p, SELECTION));
		const longer = resizeSection(placeMade(p, short), verse, 4);
		const [long] = await makeAll(tools, bandJobs(longer, SELECTION));
		const both = placeMade(longer, long);
		const clip = (q: Project) => q.tracks[0].clips.find((c) => c.sectionId === verse)!;
		const { id, takes } = clip(both);
		const choose = (q: Project, ...row: (number | null)[]) =>
			row.reduce<Project>((r, n) => chooseTake(r, id, n === null ? null : takes[n].id), q);
		expect(clip(choose(both, null, 1)).length).toBe(16);
		expect(clip(choose(both, 1, 0, null, 1)).length).toBe(16);
		expect(clip(choose(both, null, 0)).length).toBe(8);
		// one the person made shorter stays so
		const cut = {
			...both,
			tracks: both.tracks.map((t) => ({
				...t,
				clips: t.clips.map((c) => (c.id === id ? { ...c, length: 3 } : c))
			}))
		};
		expect(clip(choose(cut, null, 1)).length).toBe(3);
		// a stem that goes leaves the same silence
		tools.stems = [['other', 1]];
		const without = placeMade(both, await splitStems(tools, madeBefore(both, short.song)!));
		expect(clip(without)).toMatchObject({ active: null, takes: [takes[1]] });
		expect(clip(choose(without, 1)).length).toBe(16);
	});
});

describe('a song that was cut short', () => {
	it('is open where its sound ends, and gives nothing to what comes later', async () => {
		const tools = testTools();
		const p = testSong(['verse', 'chorus', 'outro'].map((k) => testSection(k as 'verse', 4)));
		// 48 beats would be 28.8 s: there is room for 12
		const semanticSampling = { ...RUACH_SEMANTIC, maxTokens: 300 };
		const base = { semanticSampling };
		const [made] = await makeAll(
			tools,
			bandJobs(p, SELECTION, { base, seeds: [{ lmSeed: 5, seed: 1 }] })
		);
		const q = placeMade(p, made);
		const end = (made.song.tokens.length / 25 - made.song.fit.offset) / 0.6;
		expect(end).toBeGreaterThan(17);
		expect(end).toBeLessThan(31);
		const states = sectionStates(q);
		expect(states.map((s) => s.silent)).toEqual([false, false, true]);
		expect(states.map((s) => s.open)).toEqual([0, expect.closeTo(32 - end), 16]);
		for (const { clips } of q.tracks) expect(clips.map((c) => c.sectionId)).toHaveLength(2);
		// another band keeps playing where this one has nothing
		const [whole] = await makeAll(tools, bandJobs(p, SELECTION));
		const used = placeMade(placeMade(p, whole), made, { use: true });
		expect(used.tracks[0].clips.map((c) => c.takes.findIndex((t) => t.id === c.active))).toEqual([
			1, 1, 0
		]);
	});

	it('gives nothing to a section of which it has not a beat, but does to a clip as short', async () => {
		const tools = testTools();
		const p = testSong([testSection('verse', 4), testSection('chorus', 4)]);
		// 9.8 s: a third of a beat after the verse
		const base = { semanticSampling: { ...RUACH_SEMANTIC, maxTokens: 245 } };
		const seeds = [{ lmSeed: 0, seed: 1 }];
		const [made] = await makeAll(tools, bandJobs(p, SELECTION, { base, seeds }));
		expect(made.song.tokens).toHaveLength(245);
		const q = placeMade(p, made);
		expect(sectionStates(q).map((s) => [s.silent, s.open])).toEqual([
			[false, 0],
			[true, 16]
		]);
		const [whole] = await makeAll(tools, bandJobs(p, SELECTION));
		const late = {
			...q,
			tracks: q.tracks.map((t) => ({
				...t,
				clips: t.clips.map((c) => ({ ...c, start: 15.5, length: 0.5 }))
			}))
		};
		expect(placeMade(late, whole).tracks[0].clips[0].takes).toHaveLength(2);
	});

	it('is whole when only its last chord has died away early', async () => {
		const tools = testTools();
		const p = project();
		const [made] = await makeAll(tools, bandJobs(p, SELECTION));
		const short = (seconds: number) => ({
			...made,
			song: {
				...made.song,
				fit: { ...made.song.fit, offset: made.song.tokens.length / 25 - 16 * 0.6 + seconds }
			}
		});
		// the takes themselves say how much there is: half a beat too little, and two
		expect(sectionStates(placeMade(p, short(0.3)))[1].open).toBe(0);
		expect(sectionStates(placeMade(p, short(1.2)))[1].open).toBeCloseTo(2);
	});
});

describe('a song that arrives again', () => {
	it('keeps the beats and the sections it was given meanwhile', async () => {
		const tools = testTools();
		const p = project();
		const song = await make(tools, bandJobs(p, SELECTION)[0]);
		const split = await splitStems(tools, song);
		const by = { offset: 0.5, rate: 1.02 };
		const first = placeMade(p, unsplit(song));
		const now = p.sections.reduce(
			(r, s) => splitSection(r, s.id, 1),
			correctFit(first, song.song.id, by)
		);
		const q = frozen(placeMade(now, split));
		const fit = { offset: expect.closeTo(0.5) as number, rate: 1.02, confidence: 1 };
		expect(q.songs[0].fit).toEqual(fit);
		expect(misplaced(q)).toEqual([]);
		for (const track of q.tracks) {
			// four halves, each with one take: the mix they had before is gone
			expect(track.clips.map((c) => [c.length, c.takes.length])).toEqual(Array(4).fill([4, 1]));
			for (const c of track.clips) {
				const [take] = c.takes;
				expect(take.fit).toEqual(fit);
				expect(c.active).toBe(take.id);
				const i = q.sections.findIndex((s) => s.id === c.sectionId);
				expect(take.from).toBeCloseTo(i * 2.4);
				// each half is what it was made for
				expect(take.madeFor).toBe(hashSection(q, q.sections[i]));
			}
		}
		expect(staleClips(q)).toEqual([]);
		// but not when something else was changed as well
		const metal = placeMade({ ...now, style: 'metal' }, split);
		expect(staleClips(metal)).toHaveLength(16);
		const words = { ...now, sections: now.sections.map((s) => ({ ...s, lyrics: 'other' })) };
		expect(new Set(staleClips(placeMade(words, split)).flatMap((c) => c.reasons))).toEqual(
			new Set(['lyrics'])
		);
	});

	it('is for the parts of a section that was split meanwhile, through a note of its tune', async () => {
		const tools = testTools();
		const note = (start: number, length: number) => ({ start, length, pitch: 60, velocity: 0.8 });
		// held over the first bar line and the third, and one of three to the half bar at the end
		const melody = [note(0, 1), note(10 / 3, 2), note(11.5, 1), note(44 / 3, 4 / 3)];
		const p = frozen(testSong([testSection('verse', 4, { melody }), testSection('chorus', 2)]));
		const song = await make(tools, bandJobs(p, SELECTION)[0]);
		const split = await splitStems(tools, song);
		let now = placeMade(p, unsplit(song));
		for (const bar of [3, 1]) now = splitSection(now, p.sections[0].id, bar);
		expect(now.sections.map((s) => s.bars)).toEqual([1, 2, 1, 2]);
		const q = placeMade(now, split);
		for (const c of q.tracks.flatMap((t) => t.clips))
			expect(activeTake(c)?.madeFor).toBe(
				hashSection(
					q,
					q.sections.find((s) => s.id === c.sectionId)!
				)
			);
	});

	it('has the notes that were found in it where they were heard, once its beats are put right', async () => {
		const tools = testTools();
		const p = project();
		const [made] = await makeAll(tools, bandJobs(p, SELECTION));
		const placed = placeMade(p, made);
		const [bass, ...others] = placed.tracks;
		const [clip, ...clips] = bass.clips;
		const notes = [
			{ start: 1, length: 0.5, pitch: 40, velocity: 1 },
			{ start: 7, length: 1, pitch: 43, velocity: 1 }
		];
		const takes = clip.takes.map((t) => ({ ...t, notes }));
		const q = {
			...placed,
			tracks: [{ ...bass, clips: [{ ...clip, takes }, ...clips] }, ...others]
		};
		/** Seconds of the sound they begin and last. */
		const heard = (r: Project) => {
			const { fit, notes } = r.tracks[0].clips[0].takes[0];
			const beat = (60 / r.tempo) * fit!.rate;
			return notes.flatMap((n) => [fit!.offset + n.start * beat, n.length * beat]);
		};
		const fixed = correctFit(q, made.song.id, { offset: 0.5, rate: 1.02 });
		expect(fixed.tracks[0].clips[0].takes[0].fit).toMatchObject({ rate: 1.02 });
		expect(heard(fixed)).toEqual(heard(q).map((x) => expect.closeTo(x, 9) as number));
	});

	it('is an instrument alone put right by hand, once it was listened to', async () => {
		const tools = testTools();
		let p: Project = project();
		const by = { offset: 0.5, rate: 1.02, confidence: 1 };
		const jobs = soloJobs(p, SELECTION, {
			run: { first: 1, last: 1 },
			kind: 'vocals',
			style: 'a cappella',
			takes: 1
		});
		const solos = await makeSolos(
			tools,
			jobs,
			{},
			{
				onMade(made) {
					p = placeMade(p, made);
					if (made.song.outcome.share === null) p = correctFit(p, made.song.id, by);
				}
			}
		);
		expect(solos[0].song.outcome.share).not.toBeNull();
		const fit = { ...by, offset: expect.closeTo(0.5) as number };
		expect([p.songs[0].fit, p.tracks[0].clips[0].takes[0].fit]).toEqual([fit, fit]);
	});

	it('leaves the empty clips of other sections alone', async () => {
		const tools = testTools();
		const p = project();
		const [verse, chorus] = p.sections;
		const [made] = await makeAll(tools, bandJobs(p, SELECTION, { run: { first: 0, last: 0 } }));
		const empty = newClip(chorus, 8);
		const placed = placeMade(p, made);
		const q = {
			...placed,
			tracks: placed.tracks.map((t) =>
				t.kind === 'bass' ? { ...t, clips: [...t.clips, empty] } : t
			)
		};
		expect(q.tracks[2].clips.map((c) => c.sectionId)).toEqual([verse.id, chorus.id]);
		tools.stems = [['other', 1]];
		const again = placeMade(q, await splitStems(tools, madeBefore(q, made.song)!));
		expect(again.tracks[2].clips).toEqual([empty]);
	});
});

describe('an instrument alone', () => {
	const options = {
		run: { first: 1, last: 1 },
		kind: 'bass',
		style: 'solo bass',
		takes: 1
	} as const;

	it('is added to the clip of its track and plays only when asked', async () => {
		const tools = testTools();
		const p = project();
		const [band] = await makeAll(tools, bandJobs(p, SELECTION));
		const q = placeMade(p, band);
		const solo = await make(tools, soloJobs(q, SELECTION, options)[0]);
		const added = frozen(placeMade(q, solo));
		const bass = added.tracks[2].clips.find((c) => c.sectionId === p.sections[1].id)!;
		expect(bass.takes.map((t) => t.origin.type)).toEqual(['split', 'solo']);
		expect(bass.active).toBe(bass.takes[0].id);
		// the bar of run-up is in the sound and not in the clip
		expect(bass.takes[1].from).toBeCloseTo(2.4);
		const used = placeMade(q, solo, { use: true });
		const playing = (r: Project) =>
			r.tracks.map((t) => t.clips.map((c) => activeTake(c)?.origin.type ?? null));
		expect(playing(used)).toEqual([
			['split', 'split'],
			['split', 'split'],
			['split', 'solo'],
			['split', 'split']
		]);
		// and it stays when another band is chosen
		expect(playing(useSong(used, band.song.id))).toEqual(playing(used));
		// the same one again is not another take
		expect(placeMade(used, solo)).toEqual(used);
	});

	it('is what is heard first of several when it was chosen, else the first', async () => {
		const tools = testTools();
		const p = project();
		const [a, b] = await makeSolos(tools, soloJobs(p, SELECTION, { ...options, takes: 2 }));
		const ids = [a.song.id, b.song.id];
		const first = placeMade(placeMade(p, a, { use: true }), b);
		const clip = first.tracks[0].clips[0];
		expect(songToHear(first, ids)).toBe(ids[0]);
		expect(songToHear(chooseTake(first, clip.id, clip.takes[1].id), ids)).toBe(ids[1]);
		expect(songToHear(chooseTake(first, clip.id, null), ids)).toBe(ids[0]);
		expect(songToHear(first, [])).toBeUndefined();
	});

	it('gets a clip on the track that was named, and does not play over what is there', async () => {
		const tools = testTools();
		let p: Project = project();
		const mine = newTrack('bass', p.style);
		const recording = {
			...newClip(p.sections[1], 3),
			start: 1,
			takes: [
				{
					id: 'r',
					createdAt: 0,
					origin: { type: 'recording' as const, latency: 0 },
					assetId: 'x',
					from: 0,
					fit: null,
					notes: [],
					madeFor: null,
					kept: false
				}
			],
			active: 'r'
		};
		p = addTrack(addTrack(p, newTrack('bass', p.style)), { ...mine, clips: [recording] });
		const solo = await make(tools, soloJobs(p, SELECTION, options)[0]);
		const q = placeMade(p, solo, { trackId: mine.id });
		const track = q.tracks.find((t) => t.id === mine.id)!;
		expect(track.clips).toHaveLength(2);
		expect(track.clips[0]).toBe(recording);
		expect(track.clips[1]).toMatchObject({ start: 0, length: 8, active: null });
		expect(misplaced(q)).toEqual([]);
		// on an empty track it plays at once
		const free = placeMade(project(), solo);
		expect(free.tracks).toHaveLength(0);
		const other = placeMade({ ...p, tracks: [] }, solo);
		expect(other.tracks[0].clips[0].active).toBe(other.tracks[0].clips[0].takes[0].id);
		// a new track has the words the take was made with, so it is not out of date at once
		expect(other.tracks[0].style).toBe('solo bass');
		expect(staleClips(other)).toEqual([]);
	});
});

describe('a clip that belongs to no section', () => {
	/** Two sections of 8 beats with a bass made alone in the verse, whose clip then stands elsewhere. */
	async function rig(clip: Partial<Clip>, takes = 1) {
		const tools = testTools();
		const p = project();
		const run = { first: 0, last: 0 };
		const how = { run, kind: 'bass' as const, style: 'solo bass', lines: [[]], takes };
		const [first, ...more] = await makeSolos(tools, soloJobs(p, SELECTION, how), { check: false });
		const placed = placeMade(p, first);
		const track = placed.tracks[0];
		const mine = { ...track.clips[0], sectionId: null, ...clip };
		return { p: frozen({ ...placed, tracks: [{ ...track, clips: [mine] }] }), more, tools, first };
	}
	const again = async (p: Project, first: number, last = first) => {
		const lines = Array.from({ length: last - first + 1 }, () => []);
		const how = { run: { first, last }, kind: 'bass' as const, style: 'solo bass', lines };
		return (
			await makeSolos(
				testTools(),
				soloJobs(p, SELECTION, { ...how, seeds: [{ lmSeed: 9, seed: 9 }] })
			)
		)[0];
	};

	it('takes the new take in where it covers the section, instead of a second clip on its bars', async () => {
		const { p } = await rig({ start: 1 });
		const [was] = p.tracks[0].clips;
		const q = placeMade(p, await again(p, 0), { use: true });
		expect(q.tracks[0].clips).toHaveLength(1);
		const [now] = q.tracks[0].clips;
		expect(now).toMatchObject({ id: was.id, sectionId: p.sections[0].id, start: 1, length: 8 });
		expect(now.takes).toHaveLength(2);
		// it plays, from the beat of its music that the clip begins with
		expect(activeTake(now)).toMatchObject({ id: now.takes[1].id, from: secondsPerBeat(p.tempo) });
	});

	it('is cut where the section ends when it is longer, and sounds the same around it', async () => {
		const { p } = await rig({ start: 0, length: 16 });
		const [was] = p.tracks[0].clips;
		const made = await again(p, 1);
		const q = placeMade(p, made, { hold: true, ids: sameIds() });
		const [before, own] = q.tracks[0].clips;
		expect(q.tracks[0].clips).toHaveLength(2);
		expect(before).toMatchObject({ sectionId: null, start: 0, length: 8 });
		expect(own).toMatchObject({ id: was.id, sectionId: p.sections[1].id, start: 0, length: 8 });
		expect(own.takes).toHaveLength(2);
		expect(activeTake(own)!.from).toBeCloseTo(was.takes[0].from + 8 * secondsPerBeat(p.tempo), 9);
		expect(before.active).toBe(before.takes[0].id);
		expect(before.takes[0].id).not.toBe(own.takes[0].id);
	});

	it('gets the rest of a job’s takes wherever the person has put it', async () => {
		const { p, more, first } = await rig({ start: 6 }, 3);
		const siblings = [first, ...more].map((m) => m.song.id);
		const placed = more.reduce((q, m) => placeMade(q, m, { siblings }), p);
		expect(placed.tracks[0].clips).toHaveLength(1);
		const [clip] = placed.tracks[0].clips;
		expect(clip).toMatchObject({ sectionId: null, start: 6 });
		expect(clip.takes.map((t) => t.from)).toEqual([0, 0, 0]);
		// also when the section it was made for is gone by then
		const gone = { ...p, sections: p.sections.slice(1) };
		expect(placeMade(gone, more[0], { siblings }).tracks[0].clips[0].takes).toHaveLength(2);
		// deleted, it is made anew
		const none = { ...p, tracks: [{ ...p.tracks[0], clips: [] }] };
		expect(placeMade(none, more[0], { siblings }).tracks[0].clips[0]).toMatchObject({
			sectionId: p.sections[0].id,
			start: 0
		});
	});
});
