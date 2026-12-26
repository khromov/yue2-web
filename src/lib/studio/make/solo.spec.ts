import { describe, expect, it, vi } from 'vitest';
import { CancelledError } from '../../yue2/cancelled';
import type { Clip, Fit, Note, Outcome, Project, Take } from '../model';
import { LINE_RANGES } from '../theory/lines';
import { readScore } from '../theory/score';
import { make } from './run';
import { setTempo } from './sections';
import { checkSolo, driftOf, linesOf, ownShare, scoreOf, soloJobs, soloProblem } from './solo';
import { addTrack, newClip, newTrack, placeMade } from './takes';
import { makeSolos } from './test-make';
import { frozen, SELECTION, testSection, testSong, testTools } from './test-tools';

const note = (start: number, length = 1, pitch = 72): Note => ({
	start,
	length,
	pitch,
	velocity: 1
});

const p = frozen(
	testSong([
		testSection('intro', 2),
		testSection('verse', 2, { melody: [note(0, 2, 64), note(4, 4, 67)] }),
		testSection('chorus', 1)
	])
);
const verse = { first: 1, last: 1 };

describe('the score of an instrument alone', () => {
	it('has its line and the chords, after a bar over the chord before', () => {
		const [job, ...rest] = soloJobs(p, SELECTION, { run: verse, kind: 'bass', style: 'solo bass' });
		expect(rest).toHaveLength(3);
		const { request } = job.music;
		expect(request.cot).toBe('full');
		expect(request.style).toBe('Instrumental, solo bass, 100 BPM');
		expect(request.lyrics).toBe('[Intro]\n\n[Verse]\n');
		const score = readScore(request.abc);
		expect(score.problems).toEqual([]);
		expect(score.sections.map((s) => s.bars)).toEqual([1, 2]);
		expect(score.sections[0].chords[0].chord).toBe(p.sections[0].chords[1].chord);
		for (const s of score.sections) {
			expect(s.vocal).toEqual([]);
			expect(s.ins.length).toBeGreaterThan(0);
			for (const n of s.ins) {
				expect(n.pitch).toBeGreaterThanOrEqual(LINE_RANGES.bass[0]);
				expect(n.pitch).toBeLessThanOrEqual(LINE_RANGES.bass[1]);
			}
		}
		// the beat finder gets the line too
		expect(job.score.notes).toHaveLength(score.sections.flatMap((s) => s.ins).length);
		expect(job.score.chords.reduce((sum, c) => sum + c.beats, 0)).toBe(12);
		expect(job.sections[1].id).toBe(p.sections[1].id);
	});

	it('names no chords and has no notes for drums', () => {
		const [{ music, score, made, madeFor }] = soloJobs(p, SELECTION, {
			run: verse,
			kind: 'drums',
			style: 'drums'
		});
		expect(music.request.cot).toBe('melody');
		expect(music.request.abc).not.toContain('"Am"');
		const read = readScore(music.request.abc);
		expect(read.hasChords).toBe(false);
		expect(read.sections.flatMap((s) => [...s.ins, ...s.vocal])).toEqual([]);
		expect(score.chords).toEqual([]);
		// two bars alone would be too few for it to settle on drums
		expect(read.sections.map((s) => [s.kind, s.bars])).toEqual([
			['intro', 4],
			['verse', 4],
			['verse', 2],
			['verse', 2]
		]);
		expect(made).toEqual({ first: 3, last: 3 });
		expect(madeFor.slice(0, 3)).toEqual([null, null, null]);
		expect(music.request.lyrics).toBe('[Intro]\n\n[Verse]\n\n[Verse]\n\n[Verse]\n');
	});

	it('pulls less at the style than the band, and at the words as the person has it', () => {
		const loud = { ...p, strength: { style: 3, lyrics: 2.5 } };
		const pulls = (kind: 'bass' | 'vocals') => {
			const { cfgScale, cfgLyrics } = soloJobs(loud, SELECTION, { run: verse, kind, style: '' })[0]
				.music.request;
			return [cfgScale, cfgLyrics];
		};
		expect(pulls('bass')).toEqual([1.6, 1.6]);
		expect(pulls('vocals')).toEqual([1.6, 2.5]);
	});

	it('has the words and the tune for a voice, and no chords', () => {
		const [{ music }] = soloJobs(p, SELECTION, { run: verse, kind: 'vocals', style: 'a cappella' });
		const { request } = music;
		expect(request.style).toBe('a cappella, 100 BPM');
		expect(request.cot).toBe('melody');
		expect(request.lyrics).toBe('[Intro]\n\n[Verse]\nverse line 1\nverse line 2\n');
		const read = readScore(request.abc);
		expect(read.hasChords).toBe(false);
		expect(read.sections[1].vocal.map((n) => [n.start, n.length, n.pitch])).toEqual([
			[0, 2, 64],
			[4, 4, 67]
		]);
	});

	it('takes a line that was played, its pick-up in the bar before, in the octave of the instrument', () => {
		const lines = [[note(-1), note(0, 2), note(2, 2, 74)]];
		const first = { first: 0, last: 0 };
		const [job] = soloJobs(p, SELECTION, { run: first, kind: 'bass', style: 'bass', lines });
		// also at the start of the song: there is something before it
		expect(job.sections).toHaveLength(2);
		const [up, own] = readScore(job.music.request.abc).sections;
		expect(up.ins.map((n) => [n.start, n.pitch])).toEqual([[3, 48]]);
		expect(own.ins.map((n) => [n.start, n.pitch])).toEqual([
			[0, 48],
			[2, 50]
		]);
		expect(
			soloJobs(p, SELECTION, { run: first, kind: 'bass', style: '' })[0].sections
		).toHaveLength(1);
		// in a longer run-up it comes at the end only, after a line from the chords
		const [longer] = soloJobs(p, SELECTION, {
			run: first,
			kind: 'bass',
			style: '',
			lines,
			leadBars: 8
		});
		const [far, near] = readScore(longer.music.request.abc).sections;
		expect([far.bars, near.bars]).toEqual([4, 4]);
		expect(far.ins.length).toBeGreaterThan(8);
		expect(near.ins.map((n) => n.start)).toEqual([15]);
	});

	it('strikes a pick-up that is held over the bar line once, and cuts no first note for it', () => {
		const run = { first: 0, last: 0 };
		const played = (...line: Note[]) => {
			const [job] = soloJobs(p, SELECTION, { run, kind: 'lead', style: 'solo', lines: [line] });
			// what the beats are looked for by is what is written
			const written = job.score.notes!.map((n) => n.start);
			const { sections } = readScore(job.music.request.abc);
			return [written, ...sections.map((s) => s.ins.map((n) => [n.start, n.length, n.pitch]))];
		};
		expect(played(note(-0.5, 1))).toEqual([[3.5], [[3.5, 1, 72]], []]);
		expect(played(note(-0.5, 1, 76), note(0, 0.5), note(1))).toEqual([
			[3.5, 4, 5],
			[[3.5, 0.5, 76]],
			[
				[0, 0.5, 72],
				[1, 1, 72]
			]
		]);
		// one that only came a little early is the first note, not a sixteenth before it
		expect(played(note(-0.05))).toEqual([[-0.05], [[0, 1, 72]]]);
		expect(played(note(-1), note(-0.05))).toEqual([[3, 3.95], [[3, 1, 72]], [[0, 1, 72]]]);
		// unless it is over by then: there is nothing of it to write from the bar line on
		expect(played(note(-0.12, 0.11))).toEqual([[3.88], [[3.75, 0.25, 72]], []]);
		expect(played(note(-0.12, 0.11), note(1))[1]).toEqual([[3.75, 0.25, 72]]);
		// nor is there a bar to have it in where nobody wants one
		const how = {
			run,
			kind: 'lead',
			style: 'solo',
			lines: [[note(-0.5, 1)]],
			leadBars: 0
		} as const;
		const [{ music }] = soloJobs(p, SELECTION, how);
		expect(readScore(music.request.abc).sections.map((s) => s.ins.map((n) => n.start))).toEqual([
			[0]
		]);
	});

	it('says when there is nothing to go by', () => {
		const bare = testSong([testSection('intro', 1, { chords: [], lyrics: '' })]);
		const run = { first: 0, last: 0 };
		expect(soloProblem(bare, { run, kind: 'vocals' })).toBe('nothing-to-sing');
		expect(soloProblem(bare, { run, kind: 'piano' })).toBe('nothing-to-play');
		expect(soloProblem(bare, { run, kind: 'drums' })).toBeNull();
		expect(soloProblem(bare, { run, kind: 'piano', lines: [[note(0)]] })).toBeNull();
		expect(soloProblem(p, { run: verse, kind: 'vocals' })).toBeNull();
		const tag = testSong([testSection('verse', 1, { lyrics: '[Instrumental]' })]);
		expect(soloProblem(tag, { run, kind: 'vocals' })).toBe('nothing-to-sing');
	});
});

describe('the notes of a track', () => {
	const take = (from: number, notes: Note[]): Take => ({
		id: 't',
		createdAt: 0,
		origin: { type: 'midi', name: '', instrument: 'piano' },
		assetId: null,
		from,
		fit: null,
		notes,
		madeFor: null,
		kept: false
	});
	const withClips = (...clips: Clip[]): [Project, string] => {
		const track = { ...newTrack('lead', ''), clips };
		return [addTrack(p, track), track.id];
	};

	it('go to the sections they are over', () => {
		// it stands by itself from beat 7 on, and its first 0.6 s, a beat, is cut off
		const loose: Clip = {
			...newClip(p.sections[0], 12),
			sectionId: null,
			start: 7,
			takes: [take(0.6, [note(0), note(1), note(3), note(9, 9), note(13)])],
			active: 't'
		};
		const [q, id] = withClips(loose);
		const lines = linesOf(q, id, { first: 1, last: 2 });
		expect(lines.map((l) => l.map((n) => [n.start, n.length]))).toEqual([
			// beat 7 is a pick-up to the verse, which begins with beat 8; the long note ends with the clip
			[
				[-1, 1],
				[1, 1],
				[7, 4]
			],
			[]
		]);
	});

	it('are no pick-up when they come more than a bar before', () => {
		const clip = { ...newClip(p.sections[0], 8), takes: [take(0, [note(3), note(5)])] };
		const [q, id] = withClips({ ...clip, active: 't' });
		expect(linesOf(q, id, verse)[0].map((n) => n.start)).toEqual([-3]);
	});

	it('are counted from their clip’s section, and silent clips have none', () => {
		const clip = { ...newClip(p.sections[1], 8), start: 2, takes: [take(0, [note(0)])] };
		const [q, id] = withClips({ ...clip, active: 't' });
		expect(linesOf(q, id, verse)[0].map((n) => n.start)).toEqual([2]);
		const [silent, other] = withClips(clip);
		expect(linesOf(silent, other, verse)).toEqual([[]]);
	});
});

describe('how a take came out', () => {
	const stem = (kind: 'vocals' | 'drums' | 'bass' | 'guitar' | 'other', level: number) => ({
		kind,
		audio: new Float32Array(8).fill(level)
	});

	it('is the share of its own kind, also where the splitter files it with the guitars', () => {
		const stems = [stem('vocals', 1), stem('drums', 1), stem('bass', 1), stem('guitar', 3)];
		expect(ownShare('drums', stems)).toBeCloseTo(1 / 12);
		expect(ownShare('bass', stems)).toBeCloseTo(9 / 12);
		expect(ownShare('vocals', [stem('vocals', 0)])).toBe(0);
	});

	/** A take as it was measured: how sure and how far off its beats, how clean, how much of its line. */
	const score = (
		{ share = null, heard = null }: Partial<Outcome>,
		{ confidence = 1, rate = 1 }: Partial<Fit> = {}
	) =>
		scoreOf(
			{ fit: { offset: 0, rate, confidence }, outcome: { share, heard, slip: null } },
			Math.abs(rate - 1)
		);

	it('counts a clean, steady and sure one highest', () => {
		const good = score({ share: 0.95 }, { rate: 1.001, confidence: 0.9 });
		for (const worse of [
			score({ share: 0.6 }, { rate: 1.001, confidence: 0.9 }),
			score({ share: 0.95 }, { rate: 1.001, confidence: 0.1 }),
			score({ share: 0.95 }, { rate: 0.98, confidence: 0.9 })
		])
			expect(worse).toBeLessThan(good);
	});

	it('puts a voice without the words behind every one that sings them', () => {
		// four takes of a voice as they were measured: the first two sing the words
		const [free, right, hum, other] = [
			score({ share: 0.67, heard: 0.49 }, { confidence: 0.22, rate: 0.972 }),
			score({ share: 1, heard: 0.94 }, { confidence: 0.67, rate: 0.997 }),
			score({ share: 0.69, heard: 0.28 }, { rate: 1.006 }),
			score({ share: 0.73, heard: 0.3 }, { rate: 0.998 })
		];
		expect(right).toBeGreaterThan(0.95);
		expect(free).toBeGreaterThan(2 * Math.max(hum, other));
		expect(right).toBeGreaterThan(free);
		// where nobody could listen nothing is held against it
		expect(score({ share: 1 })).toBe(1);
	});

	it('is off its own tempo by as much in a song that has another one by now', async () => {
		const tools = testTools();
		const [job] = soloJobs(p, SELECTION, { run: verse, kind: 'bass', style: 'bass', takes: 1 });
		const made = await make(tools, job);
		const song = { ...made.song, fit: { ...made.song.fit, rate: 1.015 } };
		expect(driftOf(song, p.tempo)).toBeCloseTo(0.015, 9);
		const faster = setTempo({ ...p, songs: [song] }, 140);
		expect(faster.songs[0].fit.rate).toBeGreaterThan(1.2);
		expect(driftOf(faster.songs[0], 140)).toBeCloseTo(0.015, 9);
	});

	it('has how much of its line is heard, with the splitter or without', async () => {
		const tools = testTools();
		const jobs = (kind: 'vocals' | 'drums' | 'bass') =>
			soloJobs(p, SELECTION, { run: verse, kind, style: kind, takes: 1 });
		tools.sings = 0.5;
		const seen: Outcome[] = [];
		await makeSolos(tools, jobs('vocals'), {}, { onMade: (m) => seen.push(m.song.outcome) });
		// known before the splitter is through with it
		expect(seen.map((o) => [o.share === null, o.heard])).toEqual([
			[true, expect.closeTo(0.5, 1)],
			[false, seen[0].heard]
		]);
		// what it does in the bar before the section is nobody's concern
		tools.sings = 1;
		const { hear } = tools.analysis;
		tools.analysis.hear = async (...of) => {
			const heard = await hear(...of);
			heard.track.confidence.fill(0, 0, 240);
			return heard;
		};
		const [later] = await makeSolos(tools, jobs('bass'), { check: false });
		expect(later.song.outcome).toEqual({
			share: null,
			heard: expect.closeTo(1, 1) as number,
			slip: null
		});
		// a score has no drums
		expect((await makeSolos(tools, jobs('drums')))[0].song.outcome.heard).toBeNull();
	});

	it('is not known when nobody can listen, and the take is kept', async () => {
		const tools = testTools();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const [job] = soloJobs(p, SELECTION, { run: verse, kind: 'vocals', style: '', takes: 1 });
		tools.analysis.hear = () => Promise.reject(new Error('The note finder could not be loaded.'));
		const [made] = await makeSolos(tools, [job]);
		expect([made.song.outcome.heard, made.stems.length]).toEqual([null, 1]);
		expect(warn).toHaveBeenCalledOnce();
		warn.mockRestore();
		// but a job that is stopped stops
		tools.analysis.hear = () => Promise.reject(new CancelledError());
		await expect(makeSolos(tools, [job])).rejects.toThrow(CancelledError);
	});

	it('is measured over the section, without the run-up, and a cleaned take has only its own', async () => {
		const tools = testTools();
		const job = soloJobs(p, SELECTION, { run: verse, kind: 'bass', style: 'bass', takes: 1 })[0];
		const [made] = await makeSolos(tools, [job]);
		// of the fake stems an eighth of the level is the bass's, and another the rest's
		expect(made.song.outcome.share).toBeCloseTo(
			0.125 ** 2 / (0.5 ** 2 + 0.25 ** 2 + 2 * 0.125 ** 2)
		);
		// loud drums in the bar before the section are nobody's concern
		const { split } = tools.splitter;
		tools.splitter.split = async (o) => {
			const { stems } = await split(o);
			const drums = stems.find((s) => s.kind === 'drums')!.audio;
			for (const c of [0, 1])
				drums.fill(1, (c * drums.length) / 2, (c * drums.length) / 2 + 2 * 48000);
			return { stems };
		};
		const again = await checkSolo(tools, made);
		expect(again.song.outcome.share).toBeCloseTo(made.song.outcome.share!);
		tools.splitter.split = split;
		const clean = await checkSolo(tools, made, { clean: true });
		expect(clean.song.assetId).toBe(made.song.assetId);
		const [was, is] = [made, clean].map((m) => tools.stored.get(m.stems[0].asset.id)!);
		expect(is).toEqual(was.map((x) => x * 0.25));
		// the cleaned one takes the place of the other on its clip
		const q = placeMade(placeMade(p, made), clean);
		expect(q.tracks[0].clips[0].takes.map((t) => t.assetId)).toEqual([clean.stems[0].asset.id]);
		expect(q.tracks[0].clips[0].active).toBe(q.tracks[0].clips[0].takes[0].id);
	});
});
