import { describe, expect, it, vi } from 'vitest';
import { CancelledError } from '../../yue2/cancelled';
import { FRAME_RATE, HOP, LATENT_DIM } from '../../yue2/constants';
import { validateMusicJob } from '../../yue2/edit-request';
import type { FitScore } from '../analysis/fit';
import {
	hashSection,
	secondsPerBeat,
	type Fit,
	type Project,
	type Song,
	type StemKind,
	type Take
} from '../model';
import { readScore } from '../theory/score';
import { bandJobs, madeBefore } from './band';
import type { Made, Run } from './jobs';
import { cutBy, planRedo, redoJobs, type RedoPlan, type RedoProblem } from './redo';
import { make, runsAway, splitStems } from './run';
import { makeAll } from './test-make';
import {
	copySection,
	addSection,
	moveSection,
	removeSection,
	resizeSection,
	setTempo,
	splitSection
} from './sections';
import { parseProject } from '../store/parse';
import { beatOfTake, beatsIn, beatSeconds, cutFrame, fitAt, songOf, songStarts } from './songs';
import { withStyle } from './strong-tags';
import { activeTake, correctFit, placeMade, useSong } from './takes';
import {
	clipSample,
	dice,
	frozen,
	misplaced,
	placeOf,
	seedOf,
	SELECTION,
	SPLIT,
	testSection,
	testSong,
	testTools,
	tokenAt,
	type TestTools
} from './test-tools';

const only = (n: number): Run => ({ first: n, last: n });
/** The sound's seed of a redone song is its parent's, whatever is drawn. */
const seeds = (lmSeed: number, seed = 8) => [{ lmSeed, seed }];

function planOf(p: Project, run: Run): RedoPlan {
	const answer = planRedo(p, run);
	if ('problems' in answer) throw new Error(JSON.stringify(answer.problems));
	return answer.plan;
}

function problemsOf(p: Project, run: Run): RedoProblem[] {
	const answer = planRedo(p, run);
	return 'problems' in answer ? answer.problems : [];
}

async function redo(tools: TestTools, p: Project, run: Run, seed: number): Promise<Made> {
	const [job] = redoJobs(p, planOf(p, run), { seeds: seeds(seed) });
	return splitStems(tools, await make(tools, job));
}

/** Intro 1, verse 2, chorus 2, bridge 1, outro 1 bars, made with seed 3: 120 ms late. */
async function withBand(tools: TestTools, seed = 3) {
	const p = testSong([
		testSection('intro', 1),
		testSection('verse', 2),
		testSection('chorus', 2),
		testSection('bridge', 1),
		testSection('outro', 1)
	]);
	const [made] = await makeAll(tools, bandJobs(p, SELECTION, { seeds: seeds(seed, 7) }));
	return frozen(placeMade(p, made));
}

const left = (sound: Float32Array) => sound.subarray(0, sound.length / 2);

/** Tokens where the beat doesn't go on from the one before. */
const stumbles = (tokens: readonly number[]) =>
	tokens.flatMap((t, k) => {
		const before = k ? placeOf(tokens[k - 1]) : 99;
		return before === 99 || placeOf(t) === (before + 1) % 15 ? [] : [k];
	});

/** That a song has everything of its parent but the stretch from `from` on, `resume` landing on `to`. */
function expectUntouched(
	tools: TestTools,
	song: Song,
	parent: Song,
	{ from, to, resume }: { from: number; to: number; resume: number | null }
) {
	expect(song.tokens.slice(0, from)).toEqual(parent.tokens.slice(0, from));
	const [is, was] = [song, parent].map((s) => tools.stored.get(s.assetId)!);
	const [li, lw] = [song, parent].map((s) => tools.latents.get(s.id)!);
	expect(is.length).toBe(song.tokens.length * HOP * 2);
	expect(li.length).toBe(song.tokens.length * LATENT_DIM);
	const same = (a: Float32Array, b: Float32Array) =>
		a.length === b.length && a.every((v, i) => v === b[i]);
	const parts = (sound: Float32Array) => [left(sound), sound.subarray(sound.length / 2)];
	for (const c of [0, 1]) {
		const [now, before] = [parts(is)[c], parts(was)[c]];
		expect(same(now.subarray(0, from * HOP), before.subarray(0, from * HOP))).toBe(true);
		if (resume !== null)
			expect(same(now.subarray(to * HOP), before.subarray(resume * HOP))).toBe(true);
	}
	expect(same(li.subarray(0, from * LATENT_DIM), lw.subarray(0, from * LATENT_DIM))).toBe(true);
	if (resume !== null) {
		expect(song.tokens.slice(to)).toEqual(parent.tokens.slice(resume));
		expect(same(li.subarray(to * LATENT_DIM), lw.subarray(resume * LATENT_DIM))).toBe(true);
	}
}

/** Whether what a song keeps ends with music that is, or was, made for a section. */
function isMusicOf(p: Project, sectionId: string, { song, keep }: RedoPlan['splice']): boolean {
	const before = p.sections.find((s) => s.id === sectionId)!;
	const kept = song.tokens.slice(keep - 60 * before.bars + 3, keep - 3).join();
	return p.songs.some((s) => {
		const index = s.sections.findIndex((x) => x.id === sectionId);
		if (index < 0) return false;
		const from = cutFrame(s.fit, songStarts(s, p.meter)[index], p.tempo);
		return s.tokens
			.slice(from, from + 60 * before.bars + 5)
			.join()
			.includes(kept);
	});
}

/** That each clip of some sections begins on a beat of its sound, written by a seed. */
function expectMadeBy(tools: TestTools, p: Project, sectionIds: string[], seed: number, n = -1) {
	for (const track of p.tracks)
		for (const clip of track.clips.filter((c) => sectionIds.includes(c.sectionId!))) {
			const take = clip.takes.at(n)!;
			const share = SPLIT.find(([kind]) => kind === track.kind)![1];
			const sound = left(tools.stored.get(take.assetId!)!).map((x) => x / share);
			const first = Math.round(clipSample(take) / HOP);
			expect(Math.abs(clipSample(take) - first * HOP)).toBeLessThanOrEqual(1);
			expect(placeOf(tokenAt(sound, first))).toBe(0);
			const frames = Array.from({ length: clip.length * 15 - 2 }, (_, k) => first + k);
			expect(new Set(frames.map((k) => seedOf(tokenAt(sound, k))))).toEqual(new Set([seed]));
		}
}

/** The seeds that wrote the first music frames of a take. */
function writtenBy(tools: TestTools, kind: StemKind, take: Take, frames: number): Set<number> {
	const share = SPLIT.find(([k]) => k === kind)![1];
	const sound = left(tools.stored.get(take.assetId!)!).map((x) => x / share);
	// a beat put right by hand may lie before the sound
	const first = Math.max(0, Math.ceil(clipSample(take) / HOP));
	return new Set(Array.from({ length: frames }, (_, k) => seedOf(tokenAt(sound, first + k))));
}

describe('a section in the middle', () => {
	it('goes on from what is before it and leaves the rest as it was', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		const chorus = p.sections[2];
		const changed = {
			...p,
			sections: p.sections.map((s) => (s === chorus ? { ...s, lyrics: 'other words' } : s))
		};
		const plan = planOf(changed, only(2));
		// the chorus begins with beat 12: 3 frames late, and cut one frame early
		expect(plan.splice).toMatchObject({ keep: 3 + 180 - 1, resume: 3 + 300 - 1, end: 302 });
		const [job] = redoJobs(changed, plan, { seeds: seeds(11) });
		const { request, keep } = job.music;
		expect(keep).toEqual(p.songs[0].tokens.slice(0, 182));
		expect(request.lyrics).toContain('[Chorus]\nother words\n\n[Bridge]\nbridge line 1\n');
		expect(readScore(request.abc).sections).toHaveLength(5);
		// a little past the end, and not to end before it
		expect(Math.floor(request.duration * 25)).toBe(302 + 75);
		expect(request.semanticSampling.minTokens).toBeGreaterThanOrEqual(302);
		expect(request.seed).toBe(7);

		const made = await splitStems(tools, await make(tools, job));
		expect(made.song.parentId).toBe(p.songs[0].id);
		expect(made.song.fit).toEqual(p.songs[0].fit);
		expect(made.song.sections[2].lyrics).toBe('other words');
		expectUntouched(tools, made.song, p.songs[0], { from: 182, to: 302, resume: 302 });
		expect(stumbles(made.song.tokens)).toEqual([]);
		expect(new Set(made.song.tokens.slice(182, 302).map(seedOf))).toEqual(new Set([11]));
		// only the stretch was painted, and only it was split, each with what it hears around it
		const window = tools.renders.at(-1)!.window!;
		expect([window.from, window.to]).toEqual([182, 302]);
		expect(tools.splits.at(-1)).toBe(
			Math.min(made.song.tokens.length, 302 + 25 + 75) * HOP - (182 - 25 - 75) * HOP
		);
		expect(made.assets[1].frames).toBe((302 - 182 + 50) * HOP);

		const q = placeMade(changed, made);
		expect(misplaced(q)).toEqual([]);
		for (const [i, track] of q.tracks.entries())
			for (const [j, clip] of track.clips.entries()) {
				if (clip.sectionId !== chorus.id) expect(clip).toBe(p.tracks[i].clips[j]);
				else {
					expect(clip.takes).toHaveLength(2);
					expect(clip.active).toBe(clip.takes[0].id);
					expect(clip.takes[1].madeFor).toBe(hashSection(changed, changed.sections[2]));
				}
			}
		expectMadeBy(tools, q, [chorus.id], 11);
	});

	it('can be a run of several, each getting its takes', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		const made = await redo(tools, p, { first: 1, last: 3 }, 12);
		const q = placeMade(p, made, { use: true });
		expectMadeBy(
			tools,
			q,
			p.sections.slice(1, 4).map((s) => s.id),
			12
		);
		expect(q.tracks[0].clips.map((c) => c.takes.length)).toEqual([1, 2, 2, 2, 1]);
		expect(q.tracks[0].clips.map((c) => c.active === c.takes.at(-1)!.id)).toEqual(
			Array(5).fill(true)
		);
	});

	it('is painted freely, and the song has no latents, where the old ones are gone', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		tools.latents.clear();
		const { song } = await redo(tools, p, only(2), 11);
		expect(tools.renders.at(-1)!.window!.known).toBeUndefined();
		expect(song.latents).toBe(false);
		expect(tools.latents.size).toBe(0);
	});
});

it('asks for an instrumental where the sections have tags only', async () => {
	const tools = testTools();
	const melody = [{ start: 0, length: 2, pitch: 64, velocity: 1 }];
	const p = testSong(
		['verse', 'chorus', 'bridge'].map((kind) =>
			testSection(kind as 'verse', 1, { lyrics: '[Instrumental]', melody })
		)
	);
	const [made] = await makeAll(tools, bandJobs(p, SELECTION));
	const q = placeMade(p, made);
	const { style, abc } = redoJobs(q, planOf(q, only(1)))[0].music.request;
	expect(style.startsWith('Instrumental, ')).toBe(true);
	expect(readScore(abc).sections.map((s) => [s.vocal.length, s.ins.length])).toEqual(
		Array(3).fill([0, 1])
	);
});

it('asks for the strong tags of now, whatever the song was made with', async () => {
	const tools = testTools();
	const p = await withBand(tools);
	const job = (q: Project) => redoJobs(q, planOf(q, only(1)))[0].music;
	expect(job(p)).not.toHaveProperty('emphasis');
	const strong = withStyle(p, p.style, [{ tag: 'piano', weight: 1 }]);
	expect(job(strong)).toMatchObject({
		keep: expect.any(Array) as number[],
		emphasis: [{ kind: 'tag', text: 'piano', weight: 1 }]
	});
	expect(validateMusicJob(job(strong))).toBeNull();
});

describe('the last section', () => {
	it('ends as the model ends it', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		const plan = planOf(p, only(4));
		expect(plan.splice).toMatchObject({ keep: 3 + 360 - 1, resume: null });
		const [job] = redoJobs(p, plan, { seeds: seeds(13) });
		const made = await splitStems(tools, await make(tools, job));
		const { song, to } = made;
		// the splitter hears no silence that isn't there
		expect(tools.splits.at(-1)).toBe((to - 362 + 100) * HOP);
		expect(made.assets[1].frames).toBe((to - 362 + 25) * HOP);
		expect(song.tokens.length).toBeGreaterThanOrEqual(3 + 420);
		expect(to).toBe(song.tokens.length);
		expectUntouched(tools, song, p.songs[0], { from: 362, to, resume: null });
		expect(stumbles(song.tokens)).toEqual([]);
	});
});

describe('the first section', () => {
	it('is moved until the beat goes on over its end', async () => {
		const tools = testTools();
		const p = await withBand(tools); // 3 frames late
		for (const seed of [10, 11, 13, 14]) {
			const made = await redo(tools, p, only(0), seed);
			const late = seed % 5;
			const parent = p.songs[0];
			expect(tools.music.at(-1)!.keep).toBeUndefined();
			expect(stumbles(made.song.tokens)).toEqual([]);
			expect(made.song.tokens.length).toBe(parent.tokens.length + late - 3);
			expectUntouched(tools, made.song, parent, { from: 0, to: 62 + late - 3, resume: 62 });
			// what stays is where the song's fit says
			expect(made.song.fit.offset).toBeCloseTo(late / 25);
			expectMadeBy(tools, placeMade(p, made), [p.sections[0].id], seed);
		}
		// each is heard by itself first, and then painted into the song
		expect(tools.renders.map((r) => r.window?.to ?? 0)).toEqual([0, 0, 59, 0, 60, 0, 62, 0, 63]);
	});

	it('stays where it was guessed when its beats can’t be found', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		tools.confidence = 0.1;
		const made = await redo(tools, p, only(0), 10);
		expect(made.song.tokens.length).toBe(p.songs[0].tokens.length);
		expect(made.song.fit.offset).toBeCloseTo(p.songs[0].fit.offset);
		// and says that nobody knows
		expect(made.fit).toEqual({ ...made.song.fit, confidence: 0.1 });
		// nor is a place believed that is seconds off
		tools.analysis.fit = () => Promise.resolve({ offset: -4, rate: 1, confidence: 1 });
		const far = await redo(tools, p, only(0), 10);
		expect(far.song.tokens.length).toBe(p.songs[0].tokens.length);
		expect(far.fit).toEqual({ ...far.song.fit, confidence: 0 });
	});

	it('plays by its own beat, the rest of the song by the song’s', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		const slow = { offset: 0.1, rate: 1.01, confidence: 0.9 };
		tools.analysis.fit = () => Promise.resolve(slow);
		const made = await redo(tools, p, only(0), 13);
		expect(made.fit).toEqual(slow);
		// what follows it was written too, and helps to find the beats
		const { chords } = redoJobs(p, planOf(p, only(0)))[0].score;
		expect(chords.slice(0, 2).map((c) => c.chord)).toEqual(
			p.sections.slice(0, 2).map((s) => s.chords[0].chord)
		);
		expect(made.song.fit.rate).toBe(1);
		// its fifth beat comes at 2.524 s: the verse's upbeat of 0.04 s starts 2.484 s in
		expect(made.to).toBe(62);
		const q = placeMade(p, made);
		const rate = (r: Project) => r.tracks[0].clips[0].takes[1].fit!.rate;
		expect(rate(q)).toBe(1.01);
		expect(rate(correctFit(q, made.song.id, { offset: 0, rate: 1.1 }))).toBeCloseTo(1.111);
	});
});

describe('a start that was made again', () => {
	const slow: Fit = { offset: 0.1, rate: 1.01, confidence: 0.9 };
	const fitsOf = (p: Project, section: number, take = -1) =>
		p.tracks.map((t) => t.clips[section].takes.at(take)!.fit!);

	/** That where one beat of a song ends the next one goes on, to the nearest frame. */
	function expectJoined(song: Song) {
		for (const { until, fit } of beatsIn(song).slice(0, -1)) {
			const [is, next] = [fit, fitAt(song, until)].map((f) => beatSeconds(f, until, 100));
			expect(Math.abs(is - next)).toBeLessThanOrEqual(0.5 / FRAME_RATE + 1e-9);
		}
	}

	/** The intro of a band made again, 1 % slower than the rest. */
	async function begun() {
		const tools = testTools();
		const p = await withBand(tools);
		tools.analysis.fit = () => Promise.resolve(slow);
		const made = await redo(tools, p, only(0), 13);
		return { tools, made, p, q: frozen(placeMade(p, made, { use: true })) };
	}

	it('keeps its own beat when the song is split again', async () => {
		const { tools, made, q } = await begun();
		const again = placeMade(q, await splitStems(tools, madeBefore(q, made.song)!));
		expect(fitsOf(again, 0)).toEqual(fitsOf(q, 0));
		expect(fitsOf(again, 1)).toEqual(fitsOf(q, 1));
		// with the song it was made from deleted, all of it is split
		const alone = { ...q, songs: [q.songs[1]] };
		const whole = placeMade(alone, await splitStems(tools, madeBefore(alone, made.song)!));
		expect(fitsOf(whole, 0)).toEqual(fitsOf(q, 0));
		for (const section of [1, 2, 3, 4])
			for (const fit of fitsOf(whole, section)) expect(fit).toEqual(made.song.fit);
	});

	it('is not moved when the beats of the song it was made for are put right', async () => {
		const { p, q } = await begun();
		const fixed = correctFit(q, p.songs[0].id, { offset: 0.3, rate: 1.02 });
		expect(fitsOf(fixed, 0)).toEqual(fitsOf(q, 0));
		expect(fitsOf(fixed, 1)[0]).toEqual({ offset: 0.3, rate: 1.02, confidence: 1 });
		expect(fixed.songs[1].fit.rate).toBe(1.02);
	});

	it('is gone on from in its beat', async () => {
		const { tools, q } = await begun();
		const asked: FitScore[] = [];
		tools.analysis.fit = (_, score) => {
			asked.push(score);
			return Promise.resolve(slow);
		};
		const made = await redo(tools, q, { first: 1, last: 2 }, 21);
		expect(made.fit).toEqual(slow);
		expect(fitsOf(placeMade(q, made), 1)[0].rate).toBe(1.01);
		// so far it is one stretch now, and by its beat it is listened to whether it runs away
		expect(made.song.openings).toEqual([{ ...q.songs[1].openings![0], until: 20 }]);
		expect(asked.at(-1)!.tempo).toBe(100 / 1.01);
		expect(made.song.fit.rate).toBe(1);
		// the bridge comes when its beat is over: 16 beats at 6 ms each later than they were
		const longer = (made.to - made.from) / FRAME_RATE - 16 * 0.6;
		expect(Math.abs(longer - 16 * 0.006)).toBeLessThan(1 / FRAME_RATE);
		expectJoined(made.song);
		expectUntouched(tools, made.song, q.songs[1], {
			from: made.from,
			to: made.to,
			resume: planOf(q, { first: 1, last: 2 }).splice.resume
		});
	});

	it('is a beat of its own for each start, and that of the whole song where it goes on to its end', async () => {
		const { tools, q } = await begun();
		const r = placeMade(q, await redo(tools, q, only(1), 21), { use: true });
		tools.analysis.fit = () => Promise.resolve({ offset: 0.02, rate: 0.99, confidence: 0.8 });
		const again = await redo(tools, r, only(0), 14);
		expect(beatsIn(again.song).map((b) => [b.until, b.fit.rate])).toEqual([
			[4, 0.99],
			[12, 1.01],
			[Infinity, 1]
		]);
		expectJoined(again.song);
		const end = await redo(tools, q, { first: 1, last: 4 }, 22);
		expect(end.song.fit).toEqual(slow);
		expect(end.song.openings).toBeUndefined();
		// and is put right with the start it goes on from, not with the song it was put in
		const s = placeMade(q, end);
		const by = { offset: 0.2, rate: 1.02 };
		const one = correctFit(s, end.song.id, by, 8);
		expect(one.songs[0]).toBe(s.songs[0]);
		expect(one.songs[1].fit).toBe(s.songs[1].fit);
		for (const fit of [one.songs[1].openings![0].fit, one.songs[2].fit])
			expect(fit).toEqual(near({ ...by, confidence: 1 }));
		const other = correctFit(s, s.songs[0].id, by);
		expect([fitsOf(other, 0), fitsOf(other, 1)]).toEqual([fitsOf(s, 0), fitsOf(s, 1)]);
		expect(other.songs[2]).toBe(s.songs[2]);
	});

	it('says itself how sure the beat is that a run beside it is cut by', async () => {
		const { q } = await begun();
		const [band, song] = q.songs;
		const sure = (start: number, rest: number) => {
			const openings = song.openings!.map((o) => ({ ...o, fit: { ...o.fit, confidence: start } }));
			const fit = { ...song.fit, confidence: rest };
			const r = { ...q, songs: [band, { ...song, fit, openings }] };
			return [0, 1, 2].map((n) => cutBy(planOf(r, only(n)), r.meter).confidence);
		};
		// the start ends where what follows it begins; the verse goes on from the start in its beat
		expect(sure(0.9, 0.1)).toEqual([0.1, 0.9, 0.1]);
		expect(sure(0.1, 0.9)).toEqual([0.9, 0.1, 0.9]);
	});

	it('is put right by itself, and so is what follows it', async () => {
		const { q } = await begun();
		const { id } = q.songs[1];
		const by = { offset: 0.2, rate: 1.02 };
		const start = correctFit(q, id, by, 0);
		expect(start.songs[0]).toBe(q.songs[0]);
		expect(fitsOf(start, 0)[0]).toEqual(near({ ...by, confidence: 1 }));
		expect(fitAt(start.songs[1], 0)).toEqual(fitsOf(start, 0)[0]);
		for (const n of [1, 2, 3, 4]) expect(fitsOf(start, n)).toEqual(fitsOf(q, n));
		const rest = correctFit(q, id, by, 4);
		expect(fitsOf(rest, 0)).toEqual(fitsOf(q, 0));
		expect(fitsOf(rest, 1)[0].rate).toBe(1.02);
	});

	/**
	 * The intro made again with a beat nobody could find, put right by hand to be so many seconds
	 * later, or earlier below 0: its beats end where its music doesn't.
	 */
	async function putRight(seconds: number) {
		const tools = testTools();
		const p = await withBand(tools);
		tools.analysis.fit = () => Promise.resolve({ ...slow, confidence: 0.1 });
		const made = await redo(tools, p, only(0), 13);
		const q = placeMade(p, made, { use: true });
		const { offset, rate } = fitAt(made.song, 0);
		return {
			tools,
			q: frozen(correctFit(q, made.song.id, { offset: offset - seconds, rate }, 0))
		};
	}

	it.each([0.1, 0.2, 0.3, -0.2])(
		'has none of its own music in what goes on from it, put right by %d s',
		async (seconds) => {
			const { tools, q } = await putRight(seconds);
			const made = await redo(tools, q, only(1), 21);
			// nor of its strength
			const strength = { style: 2, lyrics: 2 };
			const strong = q.sections.map((s, i) => (i === 1 ? { ...s, strength } : s));
			const plan = planOf({ ...q, sections: strong }, only(1));
			const [job] = redoJobs({ ...q, sections: strong }, plan);
			expect(job.music.guidance![1]).toMatchObject({ from: plan.splice.keep, cfgScale: 2 });
			const r = placeMade(q, made, { use: true });
			for (const track of r.tracks) {
				const heard = writtenBy(tools, track.kind, activeTake(track.clips[1])!, 118);
				expect(heard).toEqual(new Set([21]));
			}
		}
	);

	it.each([0.2, -0.2])(
		'is still the music of every song that has it, put right by %d s',
		async (seconds) => {
			const { tools, q } = await putRight(seconds);
			const verse = await redo(tools, q, only(1), 21);
			const r = placeMade(q, verse, { use: true });
			// what is new in it is the verse
			expect(madeBefore(r, verse.song)!.made).toEqual(only(1));
			const chorus = await redo(tools, r, only(2), 22);
			expect(chorus.song.parentId).toBe(verse.song.id);
			// and the verse is made again in the song that has the chorus that is heard
			const s = placeMade(r, chorus, { use: true });
			expect(planOf(s, only(1)).splice.song.id).toBe(chorus.song.id);
		}
	);

	it('leaves a clip that was pulled out over its end in time with where it was cut from', async () => {
		const { tools, made, q } = await begun();
		const { id } = made.song;
		const alone = { ...q, songs: [q.songs[1]] };
		const whole = placeMade(alone, await splitStems(tools, madeBefore(alone, made.song)!));
		// the verse of one track from a beat before its bar line on: it stands by itself then
		const [track, ...others] = whole.tracks;
		const pulled = track.clips.map((c, i) => {
			if (i !== 1) return c;
			const takes = c.takes.map((t) => ({ ...t, from: 3 * secondsPerBeat(whole.tempo) }));
			return { ...c, sectionId: null, start: 3, length: c.length + 1, takes };
		});
		const r = frozen({ ...whole, tracks: [{ ...track, clips: pulled }, ...others] });
		const take = r.tracks[0].clips[1].takes.at(-1)!;
		const beat = beatOfTake(r.songs[0], take, r.tempo);
		expect(fitAt(r.songs[0], beat)).toEqual(take.fit);
		const { offset, rate } = take.fit!;
		const rest = correctFit(r, id, { offset: offset - 0.05, rate }, beat);
		expect(fitsOf(rest, 0)).toEqual(fitsOf(r, 0));
		for (const fit of fitsOf(rest, 1)) expect(fit.offset).toBeCloseTo(offset - 0.05, 9);
		const start = correctFit(r, id, { offset: 0.2, rate: 1.02 }, 0);
		expect(fitsOf(start, 1)).toEqual(fitsOf(r, 1));
		// one that begins where its section does, or later, goes by the beat it begins at
		expect(beatOfTake(r.songs[0], r.tracks[0].clips[0].takes.at(-1)!, r.tempo)).toBe(0);
		expect(beatOfTake(r.songs[0], { ...take, from: 9 }, r.tempo)).toBeCloseTo(15);
	});

	it('is kept in another tempo and in a project’s file', async () => {
		const { tools, q } = await begun();
		const faster = setTempo(q, 125);
		expect(fitAt(faster.songs[1], 0).rate).toBeCloseTo(1.01 * 1.25);
		const { project, problems } = parseProject(JSON.parse(JSON.stringify(faster)))!;
		expect(problems).toEqual([]);
		expect(project.songs).toEqual(faster.songs);
		const again = placeMade(
			project,
			await splitStems(tools, madeBefore(project, project.songs[1])!)
		);
		expect(fitsOf(again, 0)).toEqual(fitsOf(faster, 0));
	});
});

describe('a song that has changed since', () => {
	it('takes a new, a moved, a longer and a missing section in its stride', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		const [intro, verse, chorus, bridge, outro] = p.sections.map((s) => s.id);
		const cases: [Project, Run, { from: number; to: number; resume: number | null }, string[]][] = [
			// a solo between the chorus and the bridge
			[
				addSection(p, testSection('lead', 2), 3),
				only(3),
				{ from: 302, to: 422, resume: 302 },
				[intro, verse, chorus, 'new', bridge, outro]
			],
			// the bridge before the chorus
			[
				moveSection(p, bridge, 2),
				only(2),
				{ from: 182, to: 242, resume: 182 },
				// where it was before there is music that is no section's of the project now
				[intro, verse, bridge, chorus, 'new', outro]
			],
			// a chorus of 4 bars instead of 2
			[
				resizeSection(p, chorus, 4),
				only(2),
				{ from: 182, to: 422, resume: 302 },
				[intro, verse, chorus, bridge, outro]
			],
			// without the bridge the outro comes from the chorus
			[
				removeSection(p, bridge),
				only(3),
				{ from: 302, to: 0, resume: null },
				[intro, verse, chorus, outro]
			],
			// and with a verse of half the length the chorus begins sooner
			[
				resizeSection(p, verse, 1),
				only(2),
				{ from: 122, to: 242, resume: 302 },
				[intro, verse, chorus, bridge, outro]
			]
		];
		for (const [q, run, cut, order] of cases) {
			const made = await redo(tools, q, run, 21);
			const names = made.song.sections.map((s) =>
				p.sections.some((o) => o.id === s.id) ? s.id : 'new'
			);
			expect(names).toEqual(order);
			expect(stumbles(made.song.tokens)).toEqual([]);
			const to = cut.resume === null ? made.song.tokens.length : cut.to;
			expectUntouched(tools, made.song, p.songs[0], { ...cut, to });
			const placed = placeMade(q, made);
			expect(misplaced(placed)).toEqual([]);
			expectMadeBy(tools, placed, [q.sections[run.first].id], 21);
		}
	});

	it('makes either half of a section that was split', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		const q = splitSection(p, p.sections[1].id, 1);
		expect(planOf(q, only(1)).splice).toMatchObject({ keep: 62, resume: 122, end: 122 });
		expect(planOf(q, only(2)).splice).toMatchObject({ keep: 122, resume: 182, end: 182 });
	});

	it('says why it can’t, and a short song of the run is what is left', async () => {
		const tools = testTools();
		const p = await withBand(tools);
		const [, verse, chorus, bridge] = p.sections.map((s) => s.id);
		expect(problemsOf(p, { first: 0, last: 4 })).toEqual([{ code: 'whole' }]);
		expect(problemsOf(testSong(p.sections), only(1))).toEqual([{ code: 'no-song' }]);
		expect(problemsOf(setTempo(p, 110), only(1))).toEqual([{ code: 'tempo' }]);
		expect(problemsOf({ ...p, key: 'Bm' }, only(1))).toEqual([{ code: 'key' }]);
		expect(problemsOf({ ...p, key: 'C' }, only(1))).toEqual([]);
		const twice = copySection(p, verse);
		expect(problemsOf(twice, only(3))).toEqual([
			{ code: 'not-in-song', sectionId: twice.sections[2].id }
		]);
		// verse, bridge, chorus: the bridge is after the chorus in the song
		const other = moveSection(p, bridge, 2);
		expect(problemsOf(moveSection(other, verse, 4), only(2))).toEqual([]);
		expect(problemsOf(moveSection(p, bridge, 1), only(2))).toEqual([
			{ code: 'moved', sectionId: bridge }
		]);
		expect(problemsOf(resizeSection(p, verse, 3), only(2))).toEqual([
			{ code: 'longer', sectionId: verse }
		]);
		const [job] = bandJobs(twice, SELECTION, { run: only(3) });
		expect(job.sections.map((s) => s.id).slice(1)).toEqual([chorus]);
	});
});

it('goes on from the version whose neighbours are heard', async () => {
	const tools = testTools();
	const p = await withBand(tools);
	const [a, b] = [await redo(tools, p, only(1), 21), await redo(tools, p, only(1), 22)];
	const both = placeMade(placeMade(p, a, { use: true }), b);
	// the verse of a plays, though b is newer
	expect(planOf(both, only(2)).splice.song.id).toBe(a.song.id);
	const chosen = placeMade(both, b, { use: true });
	// a version of the verse has nothing to say about the other sections
	expect(useSong(both, b.song.id)).toEqual(chosen);
	expect(chosen.tracks[0].clips.map((c) => c.active !== null)).toEqual(Array(5).fill(true));
	expect(planOf(chosen, only(2)).splice.song.id).toBe(b.song.id);
	// what neither has changed is in both: the newest will do
	expect(planOf(p, only(2)).splice.song.id).toBe(p.songs[0].id);
	const c = await redo(tools, chosen, only(3), 23);
	const last = placeMade(chosen, c, { use: true });
	expect(c.song.parentId).toBe(b.song.id);
	expect(planOf(last, only(4)).splice.song.id).toBe(c.song.id);
});

it('cares most for what it goes on from, and then for what is newest', async () => {
	const tools = testTools();
	const p = await withBand(tools);
	const [verse, outro] = [await redo(tools, p, only(1), 21), await redo(tools, p, only(4), 22)];
	const both = placeMade(placeMade(p, verse, { use: true }), outro, { use: true });
	// one song has the verse that is heard, the newer one the outro
	expect(planOf(both, only(2)).splice.song.id).toBe(verse.song.id);
	const [a, b] = [await redo(tools, p, only(2), 23), await redo(tools, p, only(2), 24)];
	const twice = placeMade(placeMade(p, a, { use: true }), b);
	expect(planOf(twice, only(2)).splice.song.id).toBe(b.song.id);
});

it('moves every version of a song when its beats are put right by hand', async () => {
	const tools = testTools();
	const p = await withBand(tools);
	const made = await redo(tools, p, only(2), 21);
	const [other] = await makeAll(tools, bandJobs(p, SELECTION));
	const q = placeMade(placeMade(p, made), other);
	const by = { offset: made.song.fit.offset - 0.05, rate: 1.004 };
	const fixed = correctFit(q, made.song.id, by);
	const [old, child, else_] = fixed.songs;
	expect(child.fit).toEqual({ offset: expect.closeTo(0.07) as number, rate: 1.004, confidence: 1 });
	expect(old.fit).toEqual(child.fit);
	expect(else_).toBe(q.songs[2]);
	const chorus = (r: Project) => r.tracks[0].clips[2].takes.map((t) => t.fit!);
	chorus(fixed).forEach((fit, i) => {
		const was = chorus(q)[i];
		expect(fit.offset - was.offset).toBeCloseTo(i < 2 ? -0.05 : 0);
		expect(fit.rate).toBeCloseTo(i < 2 ? 1.004 : 1);
	});
	expect(correctFit(q, 'nobody', by)).toBe(q);
});

it('splits a redone song again only where it is new', async () => {
	const tools = testTools();
	const p = await withBand(tools);
	const made = await redo(tools, p, { first: 1, last: 2 }, 21);
	const q = placeMade(p, made);
	const again = madeBefore(q, made.song)!;
	expect(again.made).toEqual({ first: 1, last: 2 });
	expect([again.from, again.to]).toEqual([made.from, made.to]);
	expect(again.madeFor).toEqual(made.madeFor);
	expect(madeBefore(q, p.songs[0])!.made).toEqual({ first: 0, last: 4 });
	// a take of what has changed since stays out of date
	const words = q.sections.map((s, i) => (i === 1 ? { ...s, lyrics: 'other' } : s));
	const later = madeBefore({ ...q, sections: words }, made.song)!;
	expect(later.madeFor[1]).not.toBe(hashSection(p, words[1]));
	expect(later.madeFor[2]).toBe(made.madeFor[2]);
});

describe('a section that was moved and made again there', () => {
	/** Intro, verse, chorus, bridge, outro: the bridge stood behind the intro, and was made anew. */
	async function moved(tools: TestTools) {
		const song = testSong([
			testSection('intro', 1),
			testSection('bridge', 2),
			testSection('verse', 2),
			testSection('chorus', 2),
			testSection('outro', 1)
		]);
		const [made] = await makeAll(tools, bandJobs(song, SELECTION, { seeds: seeds(3, 7) }));
		const p = moveSection(placeMade(song, made), song.sections[1].id, 3);
		const again = await redo(tools, p, only(3), 50);
		return frozen({ p, again, q: placeMade(p, again, { use: true }) });
	}

	it('is what its neighbours go on from, not the music it had before', async () => {
		const tools = testTools();
		const { q, again } = await moved(tools);
		const ids = again.song.sections.map((s) => s.id);
		expect(new Set(ids).size).toBe(6);
		// 3 frames late: the outro is at beat 36 of the new song
		const outro = planOf(q, only(4));
		expect(outro.splice).toMatchObject({ song: again.song, keep: 3 + 36 * 15 - 1, resume: null });
		const [job] = redoJobs(q, outro, { seeds: seeds(60) });
		expect(new Set(job.music.keep!.slice(-120).map(seedOf))).toEqual(new Set([50]));
		expect(job.music.request.lyrics.match(/\[.*?\]/g)).toEqual(
			['Intro', 'Bridge', 'Verse', 'Chorus', 'Bridge', 'Outro'].map((tag) => `[${tag}]`)
		);
		// and the chorus lies between the verse and it
		expect(planOf(q, only(2)).splice).toMatchObject({
			song: again.song,
			keep: 3 + 20 * 15 - 1,
			resume: 3 + 28 * 15 - 1
		});
	});

	it('is what is split with it, and all that is new', async () => {
		const tools = testTools();
		const { q, again } = await moved(tools);
		const [, , , bridge] = q.sections;
		const halves = splitSection(q, bridge.id, 1);
		expect(halves.songs[1].sections.map((s) => s.bars)).toEqual([1, 2, 2, 2, 1, 1, 1]);
		expect(planOf(halves, only(4)).splice).toMatchObject({
			song: { id: again.song.id },
			keep: 3 + 32 * 15 - 1,
			resume: 3 + 36 * 15 - 1
		});
		const before = madeBefore(q, again.song)!;
		expect(before.made).toEqual({ first: 4, last: 4 });
		expect(before.madeFor).toEqual(again.madeFor);
	});

	it('is gone on from as it is heard: its old take has its old song', async () => {
		const tools = testTools();
		const { p, again } = await moved(tools);
		const unused = placeMade(p, again);
		expect(planOf(unused, only(4)).splice.song.id).toBe(p.songs[0].id);
	});
});

it('gives a song that was being made the beats its parent was given meanwhile', async () => {
	const tools = testTools();
	const p = await withBand(tools);
	const { id, fit } = p.songs[0];
	const by = { offset: fit.offset + 0.3, rate: 1.02 };
	for (const run of [only(0), only(2)]) {
		const song = await make(tools, redoJobs(p, planOf(p, run), { seeds: seeds(12) })[0]);
		const made = await splitStems(tools, song);
		// before it was there, between its two arrivals, and after them: all the same
		const early = placeMade(correctFit(p, id, by), made);
		const between = placeMade(correctFit(placeMade(p, song), id, by), made);
		const late = correctFit(placeMade(p, made), id, by);
		const fits = (q: Project) => [
			q.songs.map((s) => [s.fit, s.openings]),
			q.tracks.map((t) => t.clips.map((c) => c.takes.map((x) => x.fit)))
		];
		expect(late.songs[1].fit).toMatchObject({ rate: 1.02, confidence: 1 });
		for (const q of [early, between]) expect(fits(q)).toEqual(near(fits(late)));
		// with nothing put right nothing is touched, whatever tempo it went through
		const there = [60, 62, 100].reduce(setTempo, placeMade(p, song));
		expect(there.songs[1].fit.rate).not.toBe(1);
		expect(fits(placeMade(there, made))).toEqual(near(fits(placeMade(p, made))));
		// put right in another tempo than it was asked for in
		const faster = (q: Project) => setTempo(q, 125);
		const inTempo = { offset: by.offset, rate: 1.3 };
		expect(fits(placeMade(correctFit(faster(p), id, inTempo), made))).toEqual(
			near(fits(correctFit(faster(placeMade(p, made)), id, inTempo)))
		);
	}
	// the measurement was sure of itself, and wrong by an offset alone
	tools.confidence = 1;
	const [sure] = await makeAll(tools, bandJobs(p, SELECTION));
	const offset = sure.song.fit.offset + 0.3;
	const q = correctFit(placeMade(p, { ...sure, stems: [] }), sure.song.id, { offset, rate: 1 });
	const take = placeMade(q, sure, { use: true }).tracks[0].clips[0].takes.at(-1)!;
	expect(take.fit).toEqual({ offset: expect.closeTo(offset) as number, rate: 1, confidence: 1 });
});

/** The same, with numbers as good as equal. */
function near(value: unknown): unknown {
	if (typeof value === 'number') return expect.closeTo(value, 9);
	if (Array.isArray(value)) return value.map(near);
	return value && typeof value === 'object'
		? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, near(v)]))
		: value;
}

it('does not believe beats that would leave next to nothing of a short first section', async () => {
	const tools = testTools();
	for (const [tempo, bars, offset, to] of [
		[200, 1, -1.2, 29],
		[200, 1, -1.1, 29],
		[100, 1, -1.9, 59],
		// nor in a long one what is seconds off
		[100, 4, -2.2, 239],
		// a quarter of a second it can well be
		[100, 1, -0.25, 53]
	]) {
		const p = testSong([testSection('intro', bars), testSection('verse', 4)], { tempo });
		const fit = (at: number): Fit => ({ offset: at, rate: 1, confidence: 0.9 });
		tools.analysis.fit = () => Promise.resolve(fit(0));
		const [band] = await makeAll(tools, bandJobs(p, SELECTION));
		const q = placeMade(p, band);
		tools.analysis.fit = () => Promise.resolve(fit(offset));
		const made = await redo(tools, q, only(0), 12);
		expect(made.to).toBe(to);
		expect(made.fit.confidence).toBe(to === 53 ? 0.9 : 0);
	}
});

describe('the beat at the end of a section made again', () => {
	/** A verse and a chorus of 6 bars each, and what the beat finder says of the end of the chorus. */
	async function ends(heard: Fit, { bars = 6, song = {} } = {}) {
		const tools = testTools();
		const p = testSong([
			testSection('verse', 2),
			testSection('chorus', bars),
			testSection('outro', 2)
		]);
		const [band] = await makeAll(tools, bandJobs(p, SELECTION, { seeds: seeds(3) }));
		const fit = { ...band.song.fit, ...song };
		const q = placeMade(p, { ...band, song: { ...band.song, fit }, fit });
		tools.fits.length = 0;
		tools.analysis.fit = (sound, score) => {
			tools.fits.push({ frames: sound.channels[0].length, score });
			return Promise.resolve(heard);
		};
		const made = await redo(tools, q, only(1), 12);
		return { made, fits: tools.fits, q };
	}

	it('is listened to over the last bars, by the beat of the song', async () => {
		const rate = 1.01;
		const { made, fits, q } = await ends(
			{ offset: -0.001, rate: 0.994, confidence: 0.9 },
			{ song: { rate } }
		);
		expect(fits).toHaveLength(1);
		const [{ frames, score }] = fits;
		// 4 bars of 2.4 s
		expect(frames / 48000).toBeCloseTo(9.6 * rate, 3);
		expect(score.tempo).toBeCloseTo(100 / rate, 9);
		expect(score.chords.map((c) => c.chord)).toEqual(
			q.sections[1].chords.slice(2).map((c) => c.chord)
		);
		expect(score.notes!.length).toBeGreaterThan(0);
		for (const n of score.notes!) expect(n.start >= 0 && n.start < 16).toBe(true);
		// 6 ‰ fast over 9.7 s
		expect(made.song.outcome.slip).toBeCloseTo(-0.001 - 0.006 * 9.6 * rate, 6);
		expect(runsAway(made.song.outcome)).toBe(true);
		// it is a word to the person: the take is there all the same
		expect(made.song.fit).toEqual(q.songs[0].fit);
		expect(made.stems).toHaveLength(4);
	});

	it('is no reason for a word when it holds', async () => {
		const { made } = await ends({ offset: 0.004, rate: 1.001, confidence: 1 });
		expect(made.song.outcome.slip).toBeCloseTo(0.0136, 4);
		expect(runsAway(made.song.outcome)).toBe(false);
	});

	it('is not claimed to be known where it isn’t', async () => {
		const off = { offset: 0.2, rate: 1 };
		const slip = async (...of: Parameters<typeof ends>) =>
			(await ends(...of)).made.song.outcome.slip;
		expect(await slip({ ...off, confidence: 0.6 })).toBeNull();
		// two bars are too few to tell a fill from another tempo
		expect(await slip({ ...off, confidence: 1 }, { bars: 2 })).toBeNull();
		// and against a song whose beat was guessed there is nothing to be off
		expect(await slip({ ...off, confidence: 1 }, { song: { confidence: 0.1 } })).toBeNull();
		expect(await slip({ ...off, confidence: 1 })).toBeCloseTo(0.2);
		expect(runsAway({ slip: null })).toBe(false);
	});

	it('costs no take when it can’t be listened to', async () => {
		const tools = testTools();
		const p = testSong([testSection('verse', 2), testSection('chorus', 6)]);
		const [band] = await makeAll(tools, bandJobs(p, SELECTION));
		const q = placeMade(p, band);
		const [job] = redoJobs(q, planOf(q, only(1)));
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		tools.analysis.fit = () => Promise.reject(new Error('The worker is gone.'));
		expect((await make(tools, job)).song.outcome.slip).toBeNull();
		expect(warn).toHaveBeenCalledOnce();
		warn.mockRestore();
		tools.analysis.fit = () => Promise.reject(new CancelledError());
		await expect(make(tools, job)).rejects.toThrow(CancelledError);
	});
});

describe('what is stored', () => {
	const planar = (seconds: number, level: number, seed: number) => {
		const random = dice(seed);
		return Float32Array.from(
			{ length: 2 * Math.round(seconds * FRAME_RATE) * HOP },
			() => (random() * 2 - 1) * level
		);
	};

	/** The song's sound and that of a version with a new chorus, both out of the store. */
	async function loud(was: number, is: number) {
		const tools = testTools();
		const p = await withBand(tools);
		const [song] = p.songs;
		const asset = await tools.sounds.writeSound(planar(song.tokens.length / 25, was, 1), 2);
		const { engine } = tools;
		tools.engine = {
			...engine,
			async render(job, h, signal) {
				const made = await engine.render(job, h, signal);
				return { ...made, audio: planar(made.audioFrames / 25, is, 2) };
			}
		};
		const q = { ...p, assets: [...p.assets, asset], songs: [{ ...song, assetId: asset.id }] };
		const { song: next } = await make(tools, redoJobs(q, planOf(q, only(2)))[0]);
		const [a, b] = [asset.id, next.assetId].map((id) => left(tools.stored.get(id)!));
		// the chorus is frames 182 to 302
		const parts = [
			[0, 182],
			[302, song.tokens.length]
		];
		return parts.map(([from, to]) => {
			let off = 0;
			for (let i = from * HOP; i < to * HOP; i++) off = Math.max(off, Math.abs(a[i] - b[i]));
			return off;
		});
	}

	it('is the old sound to the sample outside the stretch', async () => {
		expect(await loud(0.6, 0.65)).toEqual([0, 0]);
	});

	it('is within a step of 24 bits of it where a song passes 1: its file is scaled anew', async () => {
		for (const off of await loud(1.1, 1.3)) expect(off).toBeLessThanOrEqual(1.3 / 8388607);
	});
});

describe('any row of changes', () => {
	it('leaves every sample outside what is made again, and every clip in its section', async () => {
		for (let round = 0; round < 12; round++) {
			const random = dice(round + 1);
			const pick = (n: number) => Math.floor(random() * n);
			const tools = testTools();
			let p = await withBand(tools, pick(20));
			for (let step = 0; step < 8; step++) {
				const n = p.sections.length;
				const { id, bars } = p.sections[pick(n)];
				const change = pick(7);
				if (change === 0) p = copySection(p, id, pick(n + 1));
				else if (change === 1) p = moveSection(p, id, pick(n));
				else if (change === 2 && n > 2) p = removeSection(p, id);
				else if (change === 3) p = resizeSection(p, id, 1 + pick(4));
				else if (change === 4) p = splitSection(p, id, 1 + pick(bars));
				else {
					const first = pick(n);
					const run = { first, last: Math.min(n - 1, first + pick(2)) };
					const answer = planRedo(p, run);
					const seed = 30 + pick(200);
					let made: Made;
					if ('plan' in answer) {
						const { splice } = answer.plan;
						const parent = splice.song;
						// what it goes on from is the music of the section before it, whichever take that is
						if (first > 0) expect(isMusicOf(p, p.sections[first - 1].id, splice)).toBe(true);
						made = await redo(tools, p, run, seed);
						const late = made.to - splice.end;
						expectUntouched(tools, made.song, parent, {
							from: splice.keep,
							to: splice.resume === null ? made.to : splice.end + late,
							resume: splice.resume
						});
						expect(stumbles(made.song.tokens)).toEqual([]);
					} else {
						const [job] = bandJobs(p, SELECTION, { run, seeds: seeds(seed) });
						made = await splitStems(tools, await make(tools, job));
					}
					const before = p;
					const ids = p.sections.slice(run.first, run.last + 1).map((s) => s.id);
					p = placeMade(p, made, { use: random() < 0.5 });
					const outside = (q: Project) =>
						q.tracks.flatMap((t) => t.clips).filter((c) => !ids.includes(c.sectionId!));
					expect(outside(p)).toEqual(outside(before));
					expectMadeBy(tools, p, ids, seed);
				}
				frozen(p);
				expect(misplaced(p)).toEqual([]);
				for (const { sections } of p.songs)
					expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
			}
			const heard = p.tracks.flatMap((t) => t.clips.map(activeTake)).filter((t) => t !== null);
			expect(heard.length).toBeGreaterThan(0);
		}
	}, 60_000);

	it('leaves every beat on its sound, whatever starts are made again and put right', async () => {
		for (let round = 0; round < 12; round++) {
			const random = dice(100 + round);
			const pick = (n: number) => Math.floor(random() * n);
			const tools = testTools();
			let p = await withBand(tools);
			// every start is heard to keep a time of its own, or isn't understood
			tools.analysis.fit = () =>
				Promise.resolve({
					offset: random() * 0.14,
					rate: 0.98 + random() * 0.04,
					confidence: pick(4) ? 0.9 : 0.1
				});
			for (let step = 0; step < 10; step++) {
				const n = p.sections.length;
				const { id, bars } = p.sections[pick(n)];
				const song = p.songs[pick(p.songs.length)];
				const change = pick(8);
				if (change === 0) p = resizeSection(p, id, 1 + pick(3));
				else if (change === 1) p = splitSection(p, id, 1 + pick(bars));
				else if (change === 2) p = setTempo(setTempo(p, 90 + pick(40)), 100);
				else if (change === 3) p = placeMade(p, await splitStems(tools, madeBefore(p, song)!));
				else if (change === 4) {
					const beat = pick(songStarts(song, p.meter).at(-1)!);
					const { offset, rate } = fitAt(song, beat);
					const by = { offset: offset + 0.4 * (random() - 0.5), rate };
					p = correctFit(p, song.id, by, beat);
				} else {
					const first = pick(3) ? pick(n) : 0;
					const run = { first, last: Math.min(n - 1, first + pick(2)) };
					const answer = planRedo(p, run);
					if ('problems' in answer) continue;
					const { splice, made } = answer.plan;
					// each its own: two made alike would be one and the same music
					const seed = 30 + 17 * step + pick(17);
					const again = await redo(tools, p, run, seed);
					// what stays is heard on the beats it was heard on, to the nearest frame
					const [is, was] = [again.song, splice.song].map((s) => ({
						at: (beat: number) => beatSeconds(fitAt(s, beat), beat, p.tempo),
						starts: songStarts(s, p.meter)
					}));
					const after = is.starts.length - was.starts.length;
					for (const [i, beat] of is.starts.slice(0, -1).entries()) {
						if (i < made.first) expect(is.at(beat)).toBe(was.at(beat));
						if (i <= made.last) continue;
						const moved = (again.to - splice.resume!) / FRAME_RATE;
						const off = is.at(beat) - was.at(was.starts[i - after]) - moved;
						expect(Math.abs(off)).toBeLessThanOrEqual(0.5 / FRAME_RATE + 1e-6);
					}
					p = placeMade(p, again, { use: random() < 0.7 });
					// new is what was made, and nothing else is heard in it
					expect(madeBefore(p, again.song)!.made).toEqual(again.made);
					for (const { kind, clips } of p.tracks)
						for (const take of clips.map((c) => c.takes.at(-1)!))
							if (songOf(p.songs, take) === p.songs.at(-1))
								expect(writtenBy(tools, kind, take, 12)).toEqual(new Set([seed]));
				}
				frozen(p);
				// and every take has the beats its song has there
				const begins = new Map<string, number>();
				for (const take of p.tracks.flatMap((t) => t.clips.flatMap((c) => c.takes))) {
					const fit = fitAt(songOf(p.songs, take)!, take.from / secondsPerBeat(p.tempo));
					const from = fit.offset - take.fit!.offset;
					expect(take.fit!.rate).toBeCloseTo(fit.rate, 9);
					expect(from).toBeCloseTo(begins.get(take.assetId!) ?? from, 9);
					begins.set(take.assetId!, from);
				}
			}
		}
	}, 60_000);
});
