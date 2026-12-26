import { describe, expect, it } from 'vitest';
import type { Note, Project, Section } from '../model';
import { readScore } from '../theory/score';
import { bandJobs } from './band';
import type { SongJob } from './jobs';
import { planRedo, redoJobs, type RedoOptions } from './redo';
import { makeAll } from './test-make';
import { addSection, copySection, splitSection } from './sections';
import { soloJobs } from './solo';
import { sectionStates } from './stale';
import { placeMade, useSong } from './takes';
import { frozen, SELECTION, testSection, testSong, testTools } from './test-tools';
import { heardTune, songTunes } from './tunes';

const seeds = (...all: number[]) => all.map((n) => ({ lmSeed: n, seed: 7 }));

const WORDS = 'Hold on to the light\nLet it lead you home';
const project = (over: Partial<Section> = {}) =>
	frozen(
		testSong([
			testSection('intro', 1),
			testSection('verse', 4, { lyrics: 'The boats are sleeping side by side\nI count the stars' }),
			testSection('chorus', 4, { lyrics: WORDS, ...over }),
			testSection('bridge', 2, { lyrics: 'Ooh' }),
			testSection('chorus', 4, { lyrics: WORDS }),
			testSection('outro', 1)
		])
	);

/** What the singer of a job has to sing, by section. */
const sungIn = ({ music }: SongJob) =>
	readScore(music.request.abc).sections.map((s) =>
		s.vocal.map((n) => [n.start, n.length, n.pitch])
	);
const asRow = (notes: readonly Note[]) => notes.map((n) => [n.start, n.length, n.pitch]);

async function made(p: Project, seed = 3) {
	const tools = testTools();
	const [song] = await makeAll(tools, bandJobs(p, SELECTION, { seeds: seeds(seed) }));
	return { tools, p: frozen(placeMade(p, song)) };
}

function redo(p: Project, first: number, options: RedoOptions = {}) {
	const answer = planRedo(p, { first, last: first });
	if ('problems' in answer) throw new Error(JSON.stringify(answer.problems));
	return redoJobs(p, answer.plan, options);
}

describe('a song with words and no tune', () => {
	it('is asked for with a note for each syllable, for each take another tune', () => {
		const p = project();
		const jobs = bandJobs(p, SELECTION, { seeds: seeds(3, 4, 5) });
		for (const job of jobs) {
			expect(readScore(job.music.request.abc).problems).toEqual([]);
			expect(sungIn(job).map((s) => s.length)).toEqual([0, 12, 10, 1, 10, 0]);
			// the beat finder is told what is sung
			expect(job.score.notes).toHaveLength(33);
			// nobody wrote it: the record of the song says so
			expect(job.sections.every((s) => s.melody.length === 0)).toBe(true);
		}
		expect(new Set(jobs.map((j) => JSON.stringify(sungIn(j)))).size).toBe(3);
		// one song, one chorus
		expect(sungIn(jobs[0])[4]).toEqual(sungIn(jobs[0])[2]);
		expect(bandJobs(p, SELECTION, { seeds: seeds(4) })[0].music.request.abc).toBe(
			jobs[1].music.request.abc
		);
	});

	it('has the same tune when a part of it is made by itself', () => {
		const p = project();
		const [whole] = bandJobs(p, SELECTION, { seeds: seeds(3) });
		const [part] = bandJobs(p, SELECTION, { seeds: seeds(3), run: { first: 2, last: 3 } });
		// after a bar to get going
		expect(sungIn(part)).toEqual([[], ...sungIn(whole).slice(2, 4)]);
	});

	it('can be left to the model', () => {
		const [job] = bandJobs(project(), SELECTION, { tune: 'none' });
		expect(sungIn(job).flat()).toEqual([]);
		expect(job.score.notes).toEqual([]);
	});

	it('is sung as the person has it where they have a tune, and like that elsewhere', () => {
		const melody = Array.from({ length: 10 }, (_, i) => ({
			start: (i < 5 ? 0 : 8) + (i % 5),
			length: 1,
			pitch: 69 + (i % 3),
			velocity: 1
		}));
		const [job] = bandJobs(project({ melody }), SELECTION);
		expect(sungIn(job)[2]).toEqual(asRow(melody));
		expect(sungIn(job)[4]).toEqual(asRow(melody));
		expect(sungIn(job)[1]).toHaveLength(12);
	});
});

describe('a section again', () => {
	it('leaves the tunes of what stays as they were asked for, and has new ones of its own', async () => {
		const { p } = await made(project());
		const before = songTunes(p.songs[0], p.meter).map(asRow);
		expect(before[2]).toHaveLength(10);
		const jobs = redo(p, 2, { seeds: seeds(11, 12) });
		const tunes = jobs.map(sungIn);
		for (const [i, tune] of tunes.entries()) {
			expect(tune.toSpliced(2, 1)).toEqual(before.toSpliced(2, 1));
			expect(tune[2]).toHaveLength(10);
			expect(tune[2]).not.toEqual(before[2]);
			expect(jobs[i].sections[2].melody).toEqual([]);
		}
		expect(tunes[0][2]).not.toEqual(tunes[1][2]);
	});

	it('knows the tunes behind it also where the song has got longer', async () => {
		const { p } = await made(project());
		const before = songTunes(p.songs[0], p.meter).map(asRow);
		const [job] = redo(addSection(p, testSection('lead', 2), 3), 3);
		expect(sungIn(job)).toEqual(before.toSpliced(3, 0, []));
	});

	it('can keep the tune that is heard, or do without', async () => {
		const { p } = await made(project());
		const before = songTunes(p.songs[0], p.meter).map(asRow);
		for (const job of redo(p, 2, { tune: 'same', takes: 2 })) expect(sungIn(job)).toEqual(before);
		const [none] = redo(p, 2, { tune: 'none' });
		expect(sungIn(none)).toEqual(before.toSpliced(2, 1, []));
	});

	it('sings other words to the tune that is heard, as near as they go', async () => {
		const { p } = await made(project());
		const [, , chorus] = songTunes(p.songs[0], p.meter);
		const change = (lyrics: string) =>
			sungIn(
				redo({ ...p, sections: p.sections.map((s, i) => (i === 2 ? { ...s, lyrics } : s)) }, 2, {
					tune: 'same',
					seeds: seeds(9)
				})[0]
			)[2];
		// as many syllables: note for note
		expect(change('Run on to the sea\nLet it take you there')).toEqual(asRow(chorus));
		const longer = change('Run on to the wide sea\nLet it take you there');
		expect(longer).toHaveLength(11);
		expect(longer.slice(-5)).toEqual(asRow(chorus).slice(-5));
	});

	it('asks for what stays as a song from before there were guides was asked for', async () => {
		const tools = testTools();
		const empty = project();
		const [song] = await makeAll(tools, bandJobs(empty, SELECTION, { tune: 'none' }));
		const p = placeMade(empty, song);
		const [job] = redo(p, 2, { tune: 'same' });
		expect(sungIn(job).map((s) => s.length)).toEqual([0, 0, 10, 0, 0, 0]);
	});
});

describe('the tune of what is heard', () => {
	it('is that of the song whose voice plays', async () => {
		const { p, tools } = await made(project());
		const chorus = p.sections[2].id;
		const [first] = p.songs;
		expect(heardTune(p, chorus)).toMatchObject({ songId: first.id, section: first.sections[2] });
		expect(asRow(heardTune(p, chorus)!.notes)).toEqual(asRow(songTunes(first, p.meter)[2]));
		const [again] = await makeAll(tools, redo(p, 2, { seeds: seeds(11) }));
		const both = placeMade(p, again);
		expect(heardTune(both, chorus)!.songId).toBe(first.id);
		const used = useSong(both, again.song.id, [chorus]);
		expect(heardTune(used, chorus)!.songId).toBe(again.song.id);
		expect(asRow(heardTune(used, chorus)!.notes)).toEqual(asRow(songTunes(again.song, p.meter)[2]));
		expect(heardTune(p, p.sections[0].id)).toBeNull();
		expect(heardTune(p, 'nowhere')).toBeNull();
		expect(heardTune(project(), project().sections[2].id)).toBeNull();
	});

	it('goes with the halves of a section that is split', async () => {
		const { p } = await made(project());
		const whole = asRow(heardTune(p, p.sections[2].id)!.notes);
		const q = splitSection(p, p.sections[2].id, 2);
		const halves = [2, 3].map((i) => asRow(heardTune(q, q.sections[i].id)!.notes));
		const together = [...halves[0], ...halves[1].map(([at, ...rest]) => [at + 8, ...rest])];
		expect(together).toEqual(whole);
		// the halves of a copy play the music of the one it is a copy of, which was never split
		const copied = copySection(p, p.sections[2].id);
		const both = splitSection(copied, copied.sections[3].id, 2);
		expect(asRow(heardTune(both, both.sections[4].id)!.notes)).toEqual(halves[1]);
	});

	it('leaves what was made with it up to date when the person takes it for their own', async () => {
		const { p } = await made(project());
		const { notes } = heardTune(p, p.sections[2].id)!;
		const withMelody = (melody: Note[]) => ({
			...p,
			sections: p.sections.map((s, i) => (i === 2 ? { ...s, melody } : s))
		});
		const reasons = (q: Project) => sectionStates(q)[2].reasons;
		expect(reasons(withMelody(notes))).toEqual([]);
		const other = notes.map((n, i) => (i ? n : { ...n, pitch: n.pitch + 1 }));
		expect(reasons(withMelody(other))).toEqual(['melody']);
		expect(reasons(withMelody(notes.slice(1)))).toEqual(['melody']);
	});

	it('says that a tune is gone which the person had', async () => {
		const melody = [{ start: 0, length: 2, pitch: 64, velocity: 1 }];
		for (const lyrics of ['', WORDS]) {
			const { p } = await made(project({ melody, lyrics }));
			const sections = p.sections.map((s, i) => (i === 2 ? { ...s, melody: [] } : s));
			expect(sectionStates({ ...p, sections })[2].reasons).toEqual(['melody']);
		}
	});
});

describe('a voice alone', () => {
	const run = { first: 2, last: 2 };
	const solo = (p: Project, over = {}) =>
		soloJobs(p, SELECTION, { run, kind: 'vocals', style: 'a cappella', takes: 2, ...over }).map(
			(job) => sungIn(job).at(-1)!
		);

	it('sings what the band’s singer sang, as the band plays to that', async () => {
		const { p } = await made(project());
		const tune = asRow(heardTune(p, p.sections[2].id)!.notes);
		expect(solo(p)).toEqual([tune, tune]);
		const seeds = [1, 2].map((seed) => ({ lmSeed: seed, seed }));
		const [a, b] = solo(p, { tune: 'new', seeds });
		expect(a).toHaveLength(10);
		expect(a).not.toEqual(b);
		expect(solo(p, { tune: 'none' })).toEqual([[], []]);
	});

	it('has a guide where no band has played yet, and the person’s own line before all', () => {
		expect(solo(project()).map((t) => t.length)).toEqual([10, 10]);
		const line = [{ start: 1, length: 2, pitch: 70, velocity: 1 }];
		expect(solo(project(), { lines: [line] })).toEqual([asRow(line), asRow(line)]);
	});
});
