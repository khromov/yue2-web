import { describe, expect, it } from 'vitest';
import { FRAME_RATE, HOP } from '../../yue2/constants';
import { hashSection, type Project } from '../model';
import { readScore } from '../theory/score';
import { bandJobs, madeBefore } from './band';
import { make, splitSound, splitStems, unsplit } from './run';
import { makeAll } from './test-make';
import { cutFrame, songStarts } from './songs';
import { activeTake, chooseTake, placeMade, useSong } from './takes';
import {
	clipSample,
	frozen,
	misplaced,
	placeOf,
	SELECTION,
	SPLIT,
	testSection,
	testSong,
	testTools,
	tokenAt
} from './test-tools';

const seeds = (...all: number[]) => all.map((n) => ({ lmSeed: n, seed: 7 }));

const project = () =>
	frozen(
		testSong([
			testSection('intro', 1),
			testSection('verse', 2),
			testSection('chorus', 2, { strength: { style: 3, lyrics: 2.5 } }),
			testSection('outro', 1)
		])
	);

/** The clips of a section, by track kind. */
const clipsOf = (p: Project, section: number) =>
	p.tracks.map((t) => {
		const clips = t.clips.filter((c) => c.sectionId === p.sections[section].id);
		expect(clips).toHaveLength(1);
		return { track: t, clip: clips[0] };
	});

/** Whether a clip starts on a beat of its sound, as the fit says. */
function onBeat(p: Project, stored: Map<string, Float32Array>) {
	for (const track of p.tracks)
		for (const clip of track.clips)
			for (const take of clip.takes) {
				const at = clipSample(take);
				const sound = stored.get(take.assetId!)!;
				// undo what the fake splitter took of it
				const share = SPLIT.find(([kind]) => kind === track.kind)![1];
				const token = Math.round((sound[at + HOP / 4] / share) * 65536) - 1;
				expect([at % HOP, placeOf(token)]).toEqual([0, 0]);
			}
}

describe('the jobs', () => {
	it('asks for a sung song with its chords, for as long as its bars', () => {
		const p = project();
		const [job, other] = bandJobs(p, SELECTION, { takes: 2 });
		const { request, guidance, keep } = job.music;
		expect(request.style).toBe('pop rock, female vocal, electric bass, piano, 100 BPM');
		expect(request.cot).toBe('full');
		expect(request.lyrics.startsWith('[Intro]\n\n[Verse]\nverse line 1\nverse line 2\n')).toBe(
			true
		);
		const score = readScore(request.abc);
		expect(score.problems).toEqual([]);
		expect(score.sections.map((s) => [s.kind, s.bars])).toEqual([
			['intro', 1],
			['verse', 2],
			['chorus', 2],
			['outro', 1]
		]);
		// 6 bars are 14.4 s, and it sets off a little late
		expect(request.semanticSampling.minTokens).toBe(Math.ceil(14.46 * FRAME_RATE));
		expect(request.duration).toBeGreaterThan(15.9);
		expect(request.duration).toBeLessThan(18);
		expect(keep).toBeUndefined();
		// the chorus pulls harder, from its own first beat on
		expect(guidance?.map((g) => [g.from, g.cfgScale, g.cfgLyrics])).toEqual([
			[0, 2.4, 1.6],
			[180, 3, 2.5],
			[300, 2.4, 1.6]
		]);
		expect(other.music.request.lmSeed).not.toBe(request.lmSeed);
		expect(other.music.request.seed).not.toBe(request.seed);
	});

	it('asks for an instrumental where nobody sings, and for no chords where there are none', () => {
		const bare = { chords: [{ chord: '', beats: 4 }], lyrics: '' };
		const p = testSong([testSection('verse', 1, bare), testSection('chorus', 1, bare)]);
		const [{ music, score }] = bandJobs(p, SELECTION);
		expect(music.request.style.startsWith('Instrumental, ')).toBe(true);
		expect(music.request.lyrics).toBe('[Verse]\n\n[Chorus]\n');
		expect(music.request.cot).toBe('melody');
		expect(score.chords).toEqual([]);
	});

	it('takes a tag by itself for no words, and gives the tune to an instrument', () => {
		const melody = [{ start: 0, length: 2, pitch: 64, velocity: 1 }];
		const p = testSong([
			testSection('verse', 1, { lyrics: '[Instrumental]', melody }),
			testSection('chorus', 1, { lyrics: '[Guitar solo]\n' })
		]);
		const { style, lyrics, abc } = bandJobs(p, SELECTION)[0].music.request;
		expect(style.startsWith('Instrumental, ')).toBe(true);
		expect(lyrics).toBe('[Verse]\n\n[Chorus]\n');
		const [verse] = readScore(abc).sections;
		expect([verse.vocal.length, verse.ins.length]).toEqual([0, 1]);
	});

	it('are none for a project without sections', () => {
		expect(bandJobs(testSong([]), SELECTION, { takes: 2 })).toEqual([]);
	});

	it('gives a run in the middle a bar to get going, over the chords before it', () => {
		const p = project();
		const [job] = bandJobs(p, SELECTION, { run: { first: 2, last: 2 } });
		expect(job.sections.map((s) => s.bars)).toEqual([1, 2]);
		expect(job.sections[0].chords).toEqual([p.sections[1].chords[1]]);
		expect(job.made).toEqual({ first: 1, last: 1 });
		expect(job.madeFor).toEqual([null, hashSection(p, p.sections[2])]);
		// its own strength from the start: there is no change to ask for
		expect(job.music.guidance).toBeUndefined();
		expect(job.music.request.cfgScale).toBe(3);
		const [first] = bandJobs(p, SELECTION, { run: { first: 0, last: 1 } });
		expect(first.sections).toHaveLength(2);
	});
});

describe('the whole song', () => {
	it('gets a track for each stem and a clip for each section, all playing in time', async () => {
		const tools = testTools();
		const p = project();
		const [made] = await makeAll(tools, bandJobs(p, SELECTION, { seeds: seeds(3) }));
		const q = placeMade(p, made);
		expect(q.tracks.map((t) => t.kind)).toEqual(['vocals', 'drums', 'bass', 'other']);
		expect(q.tracks[2].style).toBe('solo electric bass');
		expect(misplaced(q)).toEqual([]);
		expect(q.songs[0].fit.offset).toBeCloseTo(3 / FRAME_RATE);
		expect(q.songs[0].latents).toBe(true);
		expect(q.assets).toHaveLength(5);
		q.sections.forEach((s, i) => {
			for (const { clip } of clipsOf(q, i)) {
				expect([clip.start, clip.length]).toEqual([0, 4 * s.bars]);
				expect(activeTake(clip)?.madeFor).toBe(hashSection(q, s));
			}
		});
		onBeat(q, tools.stored);
	});

	it('leaves what plays alone when there is a band, unless asked', async () => {
		const tools = testTools();
		const p = project();
		const [a, b] = await makeAll(tools, bandJobs(p, SELECTION, { seeds: seeds(3, 4) }));
		const one = placeMade(p, a);
		const both = frozen(placeMade(one, b));
		const songOfClip = (q: Project) =>
			new Set(
				q.tracks.flatMap((t) =>
					t.clips.map((c) => {
						const origin = activeTake(c)?.origin;
						return origin && 'songId' in origin ? origin.songId : null;
					})
				)
			);
		expect(songOfClip(both)).toEqual(new Set([a.song.id]));
		expect(both.tracks.every((t) => t.clips.every((c) => c.takes.length === 2))).toBe(true);
		expect(songOfClip(placeMade(one, b, { use: true }))).toEqual(new Set([b.song.id]));
		const verse = useSong(both, b.song.id, [p.sections[1].id]);
		expect(songOfClip(verse)).toEqual(new Set([a.song.id, b.song.id]));
		expect(clipsOf(verse, 1).every(({ clip }) => clip.active === clip.takes[1].id)).toBe(true);
	});

	it('does not mix the stems of two songs that were split differently', async () => {
		const tools = testTools();
		const p = project();
		const [four] = await makeAll(tools, bandJobs(p, SELECTION));
		const one = placeMade(p, four);
		tools.stems = [
			['vocals', 0.5],
			['guitar', 0.25],
			['other', 0.25]
		];
		const [three] = await makeAll(tools, bandJobs(p, SELECTION));
		const playing = (q: Project) =>
			q.tracks.flatMap((t) => (t.clips.some((c) => c.active !== null) ? [t.kind] : []));
		// the guitar is in the other song's “other” already
		expect(playing(placeMade(one, three))).toEqual(['vocals', 'drums', 'bass', 'other']);
		expect(playing(placeMade(one, three, { use: true }))).toEqual(['vocals', 'guitar', 'other']);
	});

	it('gives a clip that begins later in its section the music of that place', async () => {
		const tools = testTools();
		const p = project();
		const [a, b] = await makeAll(tools, bandJobs(p, SELECTION, { seeds: seeds(3, 4) }));
		const one = placeMade(p, a);
		const cut: Project = {
			...one,
			tracks: one.tracks.map((t) => ({
				...t,
				clips: t.clips.map((c) =>
					c.length < 8
						? c
						: {
								...c,
								start: 4,
								length: 3,
								takes: c.takes.map((x) => ({ ...x, from: x.from + 2.4 }))
							}
				)
			}))
		};
		const both = placeMade(cut, b, { use: true });
		const [{ clip }] = clipsOf(both, 1);
		expect([clip.start, clip.length]).toEqual([4, 3]);
		expect(clip.takes[1].from).toBeCloseTo(clip.takes[0].from);
		onBeat(both, tools.stored);
	});

	it('makes all songs before the first split, and never has both models on the GPU', async () => {
		const tools = testTools(); // its engine and splitter refuse to share it
		const seen: string[] = [];
		const p = project();
		await makeAll(tools, bandJobs(p, SELECTION, { takes: 2 }), {
			onStep: (s) => seen.push(s),
			onMade: (m, i) => seen.push(`${i}:${m.stems.length}`)
		});
		expect(seen.filter((s) => s.includes(':'))).toEqual(['0:0', '1:0', '0:4', '1:4']);
		expect(seen.indexOf('split')).toBeGreaterThan(seen.lastIndexOf('music'));
		// and again: the splitter has to go first
		await expect(makeAll(tools, bandJobs(p, SELECTION))).resolves.toHaveLength(1);
	});

	it('puts a song into the project as it is by then', async () => {
		const tools = testTools();
		const p = project();
		const [made] = await makeAll(tools, bandJobs(p, SELECTION));
		const [intro, verse, chorus, outro] = p.sections;
		const now = {
			...p,
			tempo: 120,
			// the verse is gone, the outro comes first, the chorus is longer
			sections: [outro, intro, { ...chorus, bars: 4 }]
		};
		const q = placeMade(now, made);
		expect(misplaced(q)).toEqual([]);
		expect(q.tracks[0].clips.some((c) => c.sectionId === verse.id)).toBe(false);
		// no more than the song has: what comes after it there is the outro
		expect(clipsOf(q, 2)[0].clip.length).toBe(8);
		// 120 for 100: it has to play faster to keep up
		expect(q.songs[0].fit.rate).toBeCloseTo(1.2);
		onBeat(q, tools.stored);
	});

	it('stops when told to, with nothing stored', async () => {
		const tools = testTools();
		const stop = new AbortController();
		const work = make(
			tools,
			bandJobs(project(), SELECTION)[0],
			{ onStep: (s) => s === 'fit' && stop.abort() },
			stop.signal
		);
		await expect(work).rejects.toThrow('Cancelled.');
		expect(tools.stored.size + tools.latents.size).toBe(0);
	});
});

describe('splitting', () => {
	it('copies no stem it need not cut', async () => {
		const tools = testTools();
		const { assets } = await make(tools, bandJobs(project(), SELECTION)[0]);
		const [asset] = assets;
		const given: Float32Array[] = [];
		const { split } = tools.splitter;
		tools.splitter.split = async (job) => {
			const { stems } = await split(job);
			given.push(...stems.map((s) => s.audio));
			return { stems };
		};
		const whole = await splitSound(tools, asset, 0, asset.frames);
		expect(whole.map((s) => given.indexOf(s.audio))).toEqual([0, 1, 2, 3]);
		const start = await splitSound(tools, asset, 0, 96000);
		expect(start[0].audio.length).toBe(2 * 96000);
		given.length = 0;
		const part = await splitSound(tools, asset, 48000, 96000);
		expect(part.map((s) => [s.kind, s.audio.length])).toEqual(
			SPLIT.map(([kind]) => [kind, 2 * 48000])
		);
		// 3 s more were heard on the right, and the 1 s there is on the left
		expect(given[0].length).toBe(2 * 5 * 48000);
		expect(part[1].audio[0]).toBe(given[1][48000]);
		expect(part[1].audio[48000]).toBe(given[1][5 * 48000 + 48000]);
	});

	it('has the GPU to itself, wherever the music is made', async () => {
		for (const place of ['browser', 'server'] as const) {
			const tools = testTools();
			const seen: string[] = [];
			const { engine } = tools;
			tools.engine = {
				...engine,
				place,
				release: () => {
					seen.push('release');
					return engine.release();
				}
			};
			const jobs = bandJobs(project(), SELECTION, { takes: 2 });
			// a server on this machine has the page's own GPU
			await makeAll(tools, jobs, { onStep: (s) => seen.push(s) });
			expect(seen.filter((s) => s === 'split' || s === 'release')).toEqual([
				'release',
				'split',
				'release',
				'split'
			]);
		}
	});

	it('takes nothing from a server that splits what it made', async () => {
		const tools = testTools();
		const seen: string[] = [];
		const { engine } = tools;
		tools.engine = {
			...engine,
			release: () => {
				seen.push('release');
				return engine.release();
			}
		};
		Object.assign(tools.splitter, { away: true });
		await makeAll(tools, bandJobs(project(), SELECTION, { takes: 1 }), {
			onStep: (s) => seen.push(s)
		}).catch((e: Error) => seen.push(e.message));
		expect(seen).toContain('split');
		expect(seen).not.toContain('release');
	});

	it('can be left out: the mix plays as one stem, until it is split', async () => {
		const tools = testTools();
		const p = project();
		const song = await make(tools, bandJobs(p, SELECTION)[0]);
		const heard = placeMade(placeMade(p, song), unsplit(song));
		expect(heard.tracks.map((t) => t.kind)).toEqual(['other']);
		const split = placeMade(heard, await splitStems(tools, song));
		expect(split.tracks.map((t) => t.kind)).toEqual(['vocals', 'drums', 'bass', 'other']);
		for (const { clip } of clipsOf(split, 1)) {
			expect(clip.takes).toHaveLength(1);
			expect(clip.active).toBe(clip.takes[0].id);
		}
		expect(split.songs).toHaveLength(1);
	});

	it('again with another model puts the new stems where the old ones played', async () => {
		const tools = testTools();
		const p = project();
		const [four] = await makeAll(tools, bandJobs(p, SELECTION));
		let q = placeMade(p, four);
		// the person has silenced the drums of the verse
		const drums = clipsOf(q, 1)[1].clip;
		q = frozen(chooseTake(q, drums.id, null));
		tools.stems = [
			['vocals', 0.5],
			['drums', 0.25],
			['guitar', 0.125],
			['other', 0.125]
		];
		const again = madeBefore(q, q.songs[0])!;
		expect(again.madeFor).toEqual(p.sections.map((s) => hashSection(p, s)));
		const six = placeMade(q, await splitStems(tools, again));
		expect(six.songs).toHaveLength(1);
		// the bass went, as its music is in another stem now
		expect(six.tracks.map((t) => [t.kind, t.clips.length])).toEqual([
			['vocals', 4],
			['drums', 4],
			['bass', 0],
			['guitar', 4],
			['other', 4]
		]);
		const playing = six.tracks.flatMap((t) =>
			t.clips.map((c) => [t.kind, activeTake(c)?.assetId === c.takes[0].assetId] as const)
		);
		expect(playing.filter(([, on]) => !on)).toEqual([['drums', false]]);
		expect(misplaced(six)).toEqual([]);
	});
});

it('finds a section’s frame in the song by the fit', async () => {
	const tools = testTools();
	const p = project();
	const { song } = await make(tools, bandJobs(p, SELECTION, { seeds: seeds(2) })[0]);
	const sound = tools.stored.get(song.assetId)!;
	const starts = songStarts(song, p.meter);
	expect(starts).toEqual([0, 4, 12, 20, 24]);
	// one frame before the beat: a beat at the start of a frame leaves no room for the crossfade
	const frame = cutFrame(song.fit, starts[1], 100);
	expect(placeOf(tokenAt(sound, frame + 1))).toBe(0);
	expect(frame).toBe(2 + 60 - 1);
});
