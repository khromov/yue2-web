import { describe, expect, it } from 'vitest';
import { beatsPerBar, SECTION_KINDS, type Meter, type Note, type Section } from '../model';
import { checkScore } from './check';
import { QUALITIES } from './chords';
import { KEYS, keyOf } from './keys';
import { DENSITIES, LINE_KINDS, writeLine } from './lines';
import {
	bandScore,
	LENGTHS,
	MAX_BARS,
	parseMeter,
	readScore,
	SECTION_WORDS,
	sectionKind,
	splitLength,
	writeScore,
	type Score,
	type ScoreSection
} from './score';
import { mergeChords } from './spans';

const HEAD = `X:1
T:
M:4/4
L:1/16
Q:1/4=100
V: Vocal clef=treble name="Vocal Melody" snm="Vocal"
V: Ins clef=treble name="Ins Melody" snm="Inst."
K:Am
`;

/** Scores the 4.6B followed bar by bar in the listening tests (docs/STUDIO.md). */
const SUNG = `${HEAD}% verse
V: Vocal
"Am"A2A2c2B2A4z4|"F"A2A2c2A2F4z4|"C"G2G2c2d2e4z4|"G"d2d2B2A2G4z4|
V: Ins
Z4|
% chorus
V: Vocal
"Dm"f4f2e2d4z4|"Am"e4e2d2c4z4|"E"B2B2^G2B2e4z4|"Am"c4B4A8|
V: Ins
Z4|
% outro
V: Vocal
"F"A4c2c2f4z4|"G"B4d2d2g4z4|"C"e4g2e2c4z4|"E"B8z8|
V: Ins
Z4|
`;
const BASS = `${HEAD}% verse
V: Vocal
"Am"z16|"F"z16|"C"z16|"G"z16|
V: Ins
A,,4A,,2A,,2E,4A,,4|F,,4F,,2F,,2C,4F,,4|C,4C,2C,2G,4C,4|G,,4G,,2G,,2D,4G,,4|
% chorus
V: Vocal
"Dm"z16|"Am"z16|"E"z16|"Am"z16|
V: Ins
D,4D,2D,2A,4D,4|A,,4A,,2A,,2E,4A,,4|E,4E,2E,2B,4E,4|A,,4A,,2A,,2E,4A,,4|
`;
const TWO_A_BAR = `${HEAD}% verse
V: Vocal
"Am"z8"F"z8|"C"z8"G"z8|"Dm"z8"Am"z8|"E"z8"Am"z8|
V: Ins
Z4|
`;
const NO_CHORDS = `${HEAD}% verse
V: Vocal
Z4|
V: Ins
Z4|
% chorus
V: Vocal
Z4|
V: Ins
Z4|
`;

/**
 * What the 3B's own scores do, put together from two of them: odd lengths, ties over bars, a chord
 * that enters late, a sharp that holds for the next note.
 */
const PLANNED = `X:1
T:
M:4/4
L:1/16
Q:1/4=84
V: Vocal clef=treble name="Vocal Melody" snm="Vocal"
V: Ins clef=treble name="Ins Melody" snm="Inst."
K:Dm
% intro
V: Vocal
z4"Dm"z12|"F"z16|"Bb"z16|"Dm"z16|
V: Ins
D,3A,2D2A,DF2A,2F2C|F,3A,2C2A,FF2A,2F2C|B,3B,2D2B,DE2B,2E2D|D,3A,2D2A,DD2A,DC2A,|
% verse
V: Vocal
"Dm"z8z2F2E2DA,-|"F"A,2z6C2CC3A,A,|"Bb"G,G,G,G,z12|"Dm"z16|
V: Ins
D8z8|Z3|
V: Vocal
"Bb"D8z2A4G2-|"C"G2z6G3F3A2-|"Dm"A16-|"Dm"A6z8z2|
V: Ins
Z3|z6D2F3E3D2|
% chorus
V: Vocal
"Bbmaj7/A"d3A-"F/A"A2B4^c2cz3|"Dm"z16|
V: Ins
A,8-A,3D2z3|Z|
`;

const section = (kind: Section['kind'], more: Partial<Section> = {}): Section => ({
	id: kind,
	kind,
	bars: 2,
	chords: [],
	lyrics: '',
	melody: [],
	strength: null,
	...more
});
const note = (start: number, length: number, pitch: number): Note => ({
	start,
	length,
	pitch,
	velocity: 0.8
});
const four: Meter = { beats: 4, unit: 4 };
const song = (sections: Section[]) => ({ tempo: 100, meter: four, key: 'Am', sections });
const row = (names: string, beats = 4) =>
	names.split(' ').map((chord) => ({ chord: chord === '-' ? '' : chord, beats }));

/** The lines of music of a voice, one string a bar. */
function barsOf(text: string, voice: 'Vocal' | 'Ins'): string[] {
	const lines = text.split('\n');
	const at = lines.flatMap((l, i) => (l === `V: ${voice}` ? [i + 1] : []));
	return at.flatMap((i) =>
		lines[i]
			.split('|')
			.slice(0, -1)
			.flatMap((bar) =>
				/^Z\d*$/.test(bar) ? Array<string>(Number(bar.slice(1) || 1)).fill('Z') : [bar]
			)
	);
}

/** What of a song's score one voice has; the sections alone without any. */
const only = (p: Parameters<typeof bandScore>[0], voice?: 'vocal' | 'ins'): Score => {
	const score = bandScore(p);
	return {
		...score,
		sections: score.sections.map((s) => ({
			...s,
			vocal: [],
			ins: [],
			...(voice && { [voice]: s[voice] })
		}))
	};
};

describe('the score the model reads', () => {
	it('is written back exactly as it was, for scores the model followed and wrote', () => {
		for (const text of [SUNG, BASS, TWO_A_BAR, PLANNED]) {
			const read = readScore(text);
			expect(read.problems).toEqual([]);
			expect(read.hasChords).toBe(true);
			expect(writeScore(read)).toBe(text);
		}
		const bare = readScore(NO_CHORDS);
		expect(bare.hasChords).toBe(false);
		expect(writeScore(bare, { chords: false })).toBe(NO_CHORDS);
	});

	it('comes from a project: the band with its chords, sung or not', () => {
		const tune = [note(0, 1, 69), note(1, 1, 72)];
		const p = song([
			section('intro', { chords: row('Am F'), melody: tune }),
			section('verse', { chords: row('C G'), melody: tune, lyrics: 'la la' }),
			section('lead', { chords: row('C G'), melody: tune, lyrics: 'not sung' })
		]);
		expect(writeScore(bandScore(p))).toBe(`${HEAD}% intro
V: Vocal
"Am"z16|"F"z16|
V: Ins
A4c4z8|Z|
% verse
V: Vocal
"C"A4c4z8|"G"z16|
V: Ins
Z2|
% solo
V: Vocal
"C"z16|"G"z16|
V: Ins
A4c4z8|Z|
`);
		expect(barsOf(writeScore(only(p, 'vocal'), { chords: false }), 'Vocal')).toEqual([
			'Z',
			'Z',
			'A4c4z8',
			'Z',
			'Z',
			'Z'
		]);
		expect(barsOf(writeScore(only(p, 'vocal'), { chords: false }), 'Ins').join('')).toBe('ZZZZZZ');
		expect(writeScore(only(p), { chords: false })).not.toMatch(/"[A-G]|[A-Ga-g]\d/);
	});

	it("holds an instrument's line, as measured, for a stem alone", () => {
		const p = song([
			section('verse', { bars: 4, chords: row('Am F C G') }),
			section('chorus', { bars: 4, chords: row('Dm Am E Am') })
		]);
		const text = writeScore({
			...bandScore(p),
			sections: p.sections.map((s) => ({
				...s,
				vocal: [],
				ins: writeLine('bass', s.chords, { key: keyOf('Am'), meter: four })
			}))
		});
		expect(text).toBe(BASS);
	});

	it('names a chord again at every bar and splits what sounds under a change', () => {
		const s: ScoreSection = {
			kind: 'verse',
			bars: 2,
			chords: [
				{ chord: 'Am', beats: 6 },
				{ chord: 'F', beats: 2 }
			],
			vocal: [note(3, 4, 69)],
			ins: []
		};
		const text = writeScore({ ...song([]), sections: [s] });
		expect(barsOf(text, 'Vocal')).toEqual(['"Am"z12A4-', '"Am"A8-"F"A4z4']);
	});

	it('splits nothing where a chord only ends', () => {
		const chords = [...row('Am -', 2), ...row('F -', 1), ...row('- C', 3)];
		const vocal = [note(0, 3, 69)];
		const text = writeScore({
			...song([]),
			sections: [{ kind: 'verse', bars: 3, chords, vocal, ins: [] }]
		});
		expect(barsOf(text, 'Vocal')).toEqual(['"Am"A12z4', '"F"z16', 'z4"C"z12']);
	});

	it('counts in thirty-seconds in 6/8, as the model does', () => {
		const text = writeScore({
			tempo: 90,
			meter: { beats: 6, unit: 8 },
			key: 'F',
			sections: [
				{
					kind: 'chorus',
					bars: 3,
					chords: row('F Bb C', 3),
					vocal: [note(0, 1.5, 69), note(1.5, 0.5, 70), note(2, 1.25, 72)],
					ins: []
				}
			]
		});
		expect(text).toContain('M:6/8\nL:1/32\nQ:1/4=90\n');
		expect(barsOf(text, 'Vocal')).toEqual(['"F"A12B4c8-', '"Bb"c2z16z6', '"C"z24']);
	});

	it('ties lengths it has no number for, the longest part first', () => {
		expect([1, 5, 7, 9, 10, 13, 15, 20, 64].map(splitLength)).toEqual([
			[1],
			[4, 1],
			[6, 1],
			[8, 1],
			[8, 2],
			[12, 1],
			[12, 3],
			[16, 4],
			[48, 16]
		]);
		for (let n = 1; n < 200; n++) {
			expect(splitLength(n).reduce((a, b) => a + b)).toBe(n);
			for (const l of splitLength(n)) expect(LENGTHS).toContain(l);
		}
	});

	it('marks a sharp once a bar for its letter, in any octave, and takes it back', () => {
		const vocal = [68, 80, 67, 79, 68].map((p, i) => note(i, 1, p));
		const text = writeScore({
			...song([]),
			sections: [{ kind: 'verse', bars: 2, chords: [], vocal, ins: [] }]
		});
		expect(barsOf(text, 'Vocal')).toEqual(['^G4g4=G4g4', '^G4z12']);
	});

	it('makes one line of notes that overlap', () => {
		const vocal = [note(0, 3, 60), note(1, 1, 64), note(1, 2, 67), note(-1, 1.5, 72)];
		const text = writeScore({
			...song([]),
			sections: [{ kind: 'verse', bars: 1, chords: [], vocal, ins: [] }]
		});
		// What began before the section still sounds, of two at once the higher stays
		expect(barsOf(text, 'Vocal')).toEqual(['c2z2G8z4']);
	});

	it('keeps the main note of two that come to one place on the grid', () => {
		const bar = (...vocal: Note[]) =>
			barsOf(
				writeScore({
					...song([]),
					sections: [{ kind: 'verse', bars: 1, chords: [], vocal, ins: [] }]
				}),
				'Vocal'
			)[0];
		// A grace note before a long one, apart from it or run into it
		expect(bar(note(0, 0.06, 72), note(0.07, 3.9, 60))).toBe('C16');
		expect(bar(note(0, 0.1, 72), note(0.04, 3.9, 60))).toBe('C16');
		// A slip after it, and three in a row
		expect(bar(note(1, 1, 60), note(1.95, 0.04, 72), note(2, 1, 64))).toBe('z4C4E4z4');
		expect(bar(note(0, 0.05, 70), note(0.05, 0.05, 71), note(0.1, 1.9, 72))).toBe('c8z8');
		// Of a chord the tune is on top, however long the rest of it sounds
		expect(bar(note(0, 4, 48), note(0, 1, 72), note(1, 1, 74))).toBe('c4d4z8');
	});

	it("leaves the next section's music alone when a section has too much of its own", () => {
		const bass = (names: string) => writeLine('bass', row(names), { key: keyOf('C'), meter: four });
		const text = writeScore({
			...song([]),
			key: 'C',
			sections: [
				{
					kind: 'verse',
					bars: 1,
					chords: row('C G'),
					vocal: [note(0, 3.5, 64), note(3.95, 0.05, 72), note(4, 1, 65), note(6, 2, 69)],
					ins: bass('C G')
				},
				{
					kind: 'chorus',
					bars: 1,
					chords: row('F'),
					vocal: [note(-1, 0.5, 62), note(1, 3, 64)],
					ins: bass('F')
				},
				{ kind: 'outro', bars: 1, chords: [], vocal: [note(-0.5, 1, 60)], ins: [] }
			]
		});
		expect(barsOf(text, 'Vocal')).toEqual(['"C"E12-E2zc', '"F"z4E12', 'C2z12z2']);
		expect(barsOf(text, 'Ins')).toEqual(['C,4C,2C,2G,4C,4', 'F,,4F,,2F,,2C,4F,,4', 'Z']);
	});

	it('puts free timing on the grid and never loses a short note', () => {
		const vocal = [note(0.02, 0.05, 69), note(0.98, 0.99, 71), note(2.13, 0.3, 72)];
		const text = writeScore({
			...song([]),
			sections: [{ kind: 'verse', bars: 1, chords: [], vocal, ins: [] }]
		});
		expect(barsOf(text, 'Vocal')).toEqual(['Az3B4zcz6']);
		// A thirty-second that is meant gets a finer unit
		const fine = writeScore({
			...song([]),
			sections: [{ kind: 'verse', bars: 1, chords: [], vocal: [note(0.125, 0.875, 69)], ins: [] }]
		});
		expect(fine).toContain('L:1/32');
		expect(barsOf(fine, 'Vocal')).toEqual(['zA6-Az24']);
	});

	it('takes the nearest chord it can name, and none for nonsense', () => {
		const s = { kind: 'verse' as const, bars: 3, chords: row('C9 what Am'), vocal: [], ins: [] };
		const text = writeScore({ ...song([]), sections: [s] });
		expect(barsOf(text, 'Vocal')).toEqual(['"C7"z16', 'Z', '"Am"z16']);
	});

	it('knows the words for sections, both ways', () => {
		for (const kind of SECTION_KINDS) expect(sectionKind(SECTION_WORDS[kind])).toBe(kind);
		expect(SECTION_WORDS.lead).toBe('solo');
		const kinds = ['Verse 2', '[Pre-Chorus]', 'prechorus', 'Guitar Solo', 'Hook', 'coda', 'x'];
		expect(kinds.map(sectionKind)).toEqual([
			'verse',
			'pre-chorus',
			'pre-chorus',
			'lead',
			'chorus',
			'outro',
			null
		]);
		// Two parts in one, as the model's own names have them
		const twos = [
			'verse and pre-chorus',
			'pre-chorus and chorus',
			'intro and verse',
			'Intro / Outro'
		];
		expect(twos.map(sectionKind)).toEqual(['verse', 'pre-chorus', 'verse', 'outro']);
	});
});

// ------------------------------------------------------------------------------- random songs

const METERS: Meter[] = [four, { beats: 3, unit: 4 }, { beats: 6, unit: 8 }, { beats: 2, unit: 4 }];

function dice(seed: number) {
	let a = seed;
	const next = () => (a = (a * 48271) % 2147483647) / 2147483647;
	return {
		next,
		pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]
	};
}

/** Any chords, any tune with rests, long notes held over bars, and lines of every instrument. */
function randomScore(seed: number): Score {
	const { next, pick } = dice(seed + 1);
	const meter = METERS[seed % METERS.length];
	const bar = beatsPerBar(meter);
	const key = pick(KEYS);
	const grid = meter.unit === 8 && next() < 0.3 ? 0.125 : 0.25;
	const tune = (beats: number): Note[] => {
		const out: Note[] = [];
		for (let at = 0; at < beats;) {
			const length = Math.min(grid * (1 + Math.floor(next() * 22)), beats - at);
			if (next() < 0.7) out.push(note(at, length, 40 + Math.floor(next() * 50)));
			at += length;
		}
		return out;
	};
	const sections = Array.from({ length: 1 + Math.floor(next() * 5) }, (): ScoreSection => {
		const bars = 1 + Math.floor(next() * 9);
		const chords = [];
		// Silence before the first chord is the one that can stand inside a bar
		for (let at = 0; at < bars * bar;) {
			const beats = Math.min(pick([0.5, 1, 1.5, 2, 3, 4, 8]), bars * bar - at);
			const name = pick([...'ABCDEFG']) + pick(['', '#', 'b']) + pick(QUALITIES);
			chords.push({ chord: at === 0 && next() < 0.2 ? '' : name + pick(['', '', '/D']), beats });
			at += beats;
		}
		return {
			kind: pick(SECTION_KINDS),
			bars,
			chords,
			vocal: tune(bars * bar),
			ins:
				next() < 0.5
					? tune(bars * bar)
					: writeLine(pick(LINE_KINDS), chords, { key, meter, density: pick(DENSITIES), seed })
		};
	});
	return { tempo: 60 + Math.floor(next() * 100), meter, key: key.name, sections };
}

/** Chords as they sound: joined where they go on, none written as D/D. */
const heard = (s: ScoreSection) =>
	mergeChords(s.chords.map((c) => ({ ...c, chord: c.chord.replace(/^(D(?![#b]).*)\/D$/, '$1') })));
const bare = (notes: Note[]) => notes.map((n) => [n.start, n.length, n.pitch]);

describe('writing and reading any song', () => {
	const songs = Array.from({ length: 240 }, (_, seed) => randomScore(seed));

	it('gives back every section, chord and note', () => {
		for (const [seed, score] of songs.entries()) {
			const read = readScore(writeScore(score));
			const where = `song ${seed}`;
			expect(read.problems, where).toEqual([]);
			expect([read.tempo, read.key, read.meter], where).toEqual([
				score.tempo,
				score.key,
				score.meter
			]);
			expect(read.sections.map((s) => [s.kind, s.bars])).toEqual(
				score.sections.map((s) => [s.kind, s.bars])
			);
			read.sections.forEach((s, i) => {
				expect(mergeChords(s.chords), `${where} section ${i}`).toEqual(heard(score.sections[i]));
				expect(bare(s.vocal), `${where} section ${i}`).toEqual(bare(score.sections[i].vocal));
				expect(bare(s.ins), `${where} section ${i}`).toEqual(bare(score.sections[i].ins));
			});
		}
	});

	it('is text the check finds nothing wrong with', () => {
		for (const score of songs) {
			expect(checkScore(writeScore(score))).toEqual([]);
			expect(checkScore(writeScore(score, { chords: false }))).toEqual([]);
		}
	});

	// Counted here by itself, not by the reader
	it('has bars that add up, in every meter, in groups of at most four', () => {
		for (const score of songs) {
			const text = writeScore(score);
			const unit = Number(/^L:1\/(\d+)$/m.exec(text)![1]);
			const wants = (score.meter.beats / score.meter.unit) * unit;
			for (const voice of ['Vocal', 'Ins'] as const) {
				const bars = barsOf(text, voice);
				expect(bars).toHaveLength(score.sections.reduce((sum, s) => sum + s.bars, 0));
				for (const bar of bars.filter((b) => b !== 'Z')) {
					const music = bar.replace(/"[^"]*"/g, '');
					const lengths = [...music.matchAll(/[A-Ga-gz][,']*(\d*)/g)].map((m) => Number(m[1] || 1));
					expect(
						lengths.reduce((a, b) => a + b, 0),
						bar
					).toBe(wants);
					for (const l of lengths) expect(LENGTHS).toContain(l);
				}
			}
			const lines = text.split('\n');
			for (const [i, l] of lines.entries()) {
				if (l !== 'V: Vocal') continue;
				const [vocal, ins] = [lines[i + 1], lines[i + 3]].map((m) =>
					m
						.split('|')
						.slice(0, -1)
						.reduce((n, bar) => n + (/^Z/.test(bar) ? Number(bar.slice(1) || 1) : 1), 0)
				);
				expect(vocal).toBeLessThanOrEqual(4);
				expect(ins).toBe(vocal);
			}
		}
	});

	it('keeps a note that is held into the next section', () => {
		const held = [note(6, 4, 72)];
		const score: Score = {
			...song([]),
			sections: [
				{ kind: 'verse', bars: 2, chords: row('C C'), vocal: held, ins: [] },
				{ kind: 'chorus', bars: 1, chords: row('F'), vocal: [note(3, 1, 74)], ins: [] }
			]
		};
		const read = readScore(writeScore(score));
		expect(bare(read.sections[0].vocal)).toEqual([[6, 4, 72]]);
		expect(bare(read.sections[1].vocal)).toEqual([[3, 1, 74]]);
	});
});

// ------------------------------------------------------------------------------ other scores

describe('reading what others wrote', () => {
	const read = (music: string, head = HEAD) => readScore(head + music);
	const codes = (music: string, head = HEAD) => read(music, head).problems.map((p) => p.code);

	it('cuts chords at the bars and takes a bar without one for none', () => {
		const { sections } = read('% verse\nV: Vocal\n"Am"z16|"Am"z8"F"z8|z16|"C"z16|\nV: Ins\nZ4|\n');
		expect(sections[0].chords).toEqual([
			{ chord: 'Am', beats: 4 },
			{ chord: 'Am', beats: 2 },
			{ chord: 'F', beats: 2 },
			{ chord: '', beats: 4 },
			{ chord: 'C', beats: 4 }
		]);
	});

	it('takes a chord before a rest of several bars for all of them', () => {
		const { sections, problems } = read('% verse\nV: Vocal\n"Am"Z2|"F"Z|\nV: Ins\nZ3|\n');
		expect(problems).toEqual([]);
		expect(sections[0].chords).toEqual(row('Am Am F'));
	});

	it('lets a chord hold over the bars in scores that are not the model’s', () => {
		const text = 'X:1\nT:Tune\nM:3/4\nL:1/8\nQ:1/4=90\nK:G\n"G"B2d2B2|d4B2|"D7"A6|G6|]\n';
		const { sections, meter, key, tempo } = readScore(text);
		expect([meter, key, tempo]).toEqual([{ beats: 3, unit: 4 }, 'G', 90]);
		expect(mergeChords(sections[0].chords)).toEqual([
			{ chord: 'G', beats: 6 },
			{ chord: 'D7', beats: 6 }
		]);
		expect(bare(sections[0].vocal).slice(0, 3)).toEqual([
			[0, 1, 71],
			[1, 1, 74],
			[2, 1, 71]
		]);
	});

	it('reads voices under other names, whole parts one after the other', () => {
		const text = `X:1
M:4/4
L:1/4
Q:120
K:C
V:1
[V:1] C D E F|G4|
V:2
C,4|"C"E,4|
`;
		const { sections } = readScore(text);
		expect(sections[0].bars).toBe(2);
		expect(sections[0].vocal.map((n) => n.pitch)).toEqual([60, 62, 64, 65, 67]);
		expect(sections[0].ins.map((n) => n.pitch)).toEqual([48, 52]);
		expect(mergeChords(sections[0].chords)).toEqual([
			{ chord: '', beats: 4 },
			{ chord: 'C', beats: 4 }
		]);
	});

	it('tells voices of other names apart by the name, not its capitals, and reports a third', () => {
		const text = `X:1\nM:4/4\nL:1/4\nQ:120\nK:C\nV:Tune\nc4|\nV:Low\nC4|\nV:tune\nd4|\nV:LOW\nD4|\n`;
		const { sections, problems } = readScore(text);
		expect(problems).toEqual([]);
		expect(bare(sections[0].vocal)).toEqual([
			[0, 4, 72],
			[4, 4, 74]
		]);
		expect(bare(sections[0].ins)).toEqual([
			[0, 4, 60],
			[4, 4, 62]
		]);
		expect(readScore(`${text}V:Third\nE4|\n`).problems[0]).toMatchObject({
			code: 'voice-unknown',
			params: { name: 'Third', voice: 'ins' }
		});
	});

	it('fills a short bar, cuts a long one, and goes on in time', () => {
		const r = read('% verse\nV: Vocal\n"C"c8|"F"f12a8b2|"G"g16|\nV: Ins\nZ3|\n');
		expect(r.problems.map((p) => [p.code, p.bar, p.params])).toEqual([
			['bar-short', 0, { has: 8, wants: 16 }],
			['bar-long', 1, { has: 22, wants: 16 }]
		]);
		expect(bare(r.sections[0].vocal)).toEqual([
			[0, 2, 72],
			[4, 3, 77],
			[7, 1, 81],
			[8, 4, 79]
		]);
	});

	it('gives the shorter voice the bars it lacks', () => {
		const r = read(
			'% verse\nV: Vocal\n"C"c16|"F"f16|\nV: Ins\nZ|\n% chorus\nV: Vocal\n"G"g16|\nV: Ins\nc16|\n'
		);
		expect(r.problems.map((p) => [p.code, p.line, p.params])).toEqual([
			['bar-count', 13, { vocal: 2, ins: 1 }]
		]);
		expect(bare(r.sections[1].ins)).toEqual([[0, 4, 72]]);
	});

	it('finds the notes a quote has swallowed', () => {
		const r = read('% verse\nV: Vocal\n"Ea4g2f2e8-|"Am"e4d4c8|\nV: Ins\nZ2|\n');
		expect(r.problems.map((p) => p.code)).toEqual(['quote-open']);
		expect(mergeChords(r.sections[0].chords).map((c) => c.chord)).toEqual(['E', 'Am']);
		expect(bare(r.sections[0].vocal)[3]).toEqual([2, 3, 76]);
	});

	it('reads a score that was cut off in the middle', () => {
		const r = read('% verse\nV: Vocal\n"C"c16|"F"f8g4-|"G\nV: Ins\nZ');
		expect(r.sections[0].bars).toBe(2);
		expect(bare(r.sections[0].vocal)).toEqual([
			[0, 4, 72],
			[4, 2, 77],
			[6, 1, 79]
		]);
		expect(codes('% verse\nV: Vocal\n"C"c16')).toContain('line-end');
	});

	it('takes near names for chords and keys and says so', () => {
		const r = read(
			'% verse\nV: Vocal\n"Cadd9"z8"xyz"z8|\nV: Ins\nZ|\n',
			HEAD.replace('K:Am', 'K:D#')
		);
		expect(r.key).toBe('Eb');
		expect(r.problems.map((p) => [p.code, p.params])).toEqual([
			['key-unknown', { key: 'D#', nearest: 'Eb' }],
			['chord-unknown', { chord: 'Cadd9', nearest: 'C' }],
			['chord-unknown', { chord: 'xyz' }]
		]);
		expect(readScore(HEAD.replace('K:Am', 'K:Ddor')).key).toBe('C');
	});

	it('keeps pitches through a change of key and makes room for one of meter', () => {
		const r = read(
			'% verse\nV: Vocal\n"Am"A16|\nV: Ins\nZ|\nV: Vocal\nM:2/4\nK:E\n"E"G8|\nV: Ins\nM:2/4\nK:E\nZ|\nV: Vocal\nM:4/4\n"E"[K:Am]G16|\nV: Ins\nM:4/4\nK:Am\nZ|\n'
		);
		expect(r.sections[0].bars).toBe(3);
		expect(bare(r.sections[0].vocal)).toEqual([
			[0, 4, 69],
			[4, 2, 68],
			[8, 4, 67]
		]);
		expect(r.sections[0].chords.reduce((sum, c) => sum + c.beats, 0)).toBe(12);
		expect(r.changes[0]).toEqual({ bar: 1, meter: { beats: 2, unit: 4 }, key: 'E' });
		expect(r.changes[1]).toMatchObject({ bar: 2, meter: { beats: 4, unit: 4 } });
	});

	it('carries a sign over the bar line with a tie, and only there', () => {
		const r = read('% verse\nV: Vocal\n"A"z8^c8-|c8c8|\nV: Ins\nZ2|\n');
		expect(bare(r.sections[0].vocal)).toEqual([
			[2, 4, 73],
			[6, 2, 72]
		]);
	});

	it('starts with a verse when nothing is named, and drops names without music', () => {
		const r = read(
			'V: Vocal\n"C"z16|\nV: Ins\nZ|\n% intro\n% chorus\nV: Vocal\n"C"z16|\nV: Ins\nZ|\n% outro\n'
		);
		expect(r.sections.map((s) => [s.label, s.kind, s.firstBar, s.bars])).toEqual([
			['', 'verse', 0, 1],
			['chorus', 'chorus', 1, 1]
		]);
	});

	it('finds the score among the words around it', () => {
		const good = PLANNED.replace('M:4/4', 'M:8/8');
		const plain = readScore(good);
		for (const text of [
			`My song\n${good}`,
			`Here is a score | in D minor:\n\`\`\`abc\n${good}\`\`\`\nI hope you like it.\n`,
			good.replace('T:\n', 'T:\nby somebody\n')
		]) {
			const r = readScore(text);
			expect(r.sections).toEqual(plain.sections);
			expect([r.meter, r.key, r.tempo]).toEqual([plain.meter, plain.key, plain.tempo]);
			expect(new Set(r.problems.map((p) => p.code))).toEqual(new Set(['token']));
		}
		expect(readScore(`\ufeff${good}`)).toEqual(plain);
		// Music without a head is still music, a first line of words is not
		const bareMusic = '"Am"A16|"F"c16|';
		for (const text of [bareMusic, `My song\n${bareMusic}`])
			expect(bare(readScore(text).sections[0].vocal)).toEqual([
				[0, 4, 69],
				[4, 4, 72]
			]);
	});

	it('reads the key by its name in any letters, notes included', () => {
		const pitches = (key: string) =>
			readScore(`X:1\nM:4/4\nL:1/16\nQ:1/4=90\nK:${key}\nF16|C16|\n`).sections[0].vocal.map(
				(n) => n.pitch
			);
		for (const key of ['D', 'D Major', 'DMaj', 'B Minor', 'e Dorian'])
			expect(pitches(key), key).toEqual([66, 61]);
	});

	it('goes on where a line break is missing', () => {
		const group = (name: string) => `% ${name}\nV: Vocal\n"C"c16|\nV: Ins\nC16|\n`;
		const good = read(group('verse') + group('chorus'));
		for (const joined of ['|% chorus\n', '|\n% chorusV: Vocal\n', '|% chorusV: Vocal\n']) {
			const text = (group('verse') + group('chorus')).replace(
				joined.includes('V:') ? '|\n% chorus\nV: Vocal\n' : '|\n% chorus\n',
				joined
			);
			const r = read(text);
			expect(r.sections, joined).toEqual(good.sections);
			expect(new Set(r.problems.map((p) => p.code))).toEqual(new Set(['line-joined']));
		}
		// After the first voice it can't be the next section: the second one still belongs to this
		const early = read('% verse\nV: Vocal\n"C"c16|% chorus\nV: Ins\nC16|\n');
		expect(early.sections.map((s) => [s.kind, s.bars])).toEqual([['verse', 1]]);
		expect(early.problems.map((p) => p.code)).toEqual(['token']);
	});

	it('stops at more bars than a song can have', () => {
		const r = read(`% verse\nV: Vocal\n${'Z999|'.repeat(400)}\nV: Ins\n${'z16|'.repeat(1200)}\n`);
		expect(r.sections.map((s) => s.bars)).toEqual([MAX_BARS]);
		expect(r.sections[0].chords).toHaveLength(MAX_BARS);
		expect(r.problems.filter((p) => p.code === 'too-long')).toMatchObject([
			{ line: 11, column: 6, params: { most: MAX_BARS } }
		]);
		expect(
			codes(`% verse\nV: Vocal\n${'z16|'.repeat(MAX_BARS)}\nV: Ins\nZ${MAX_BARS}|\n`)
		).not.toContain('too-long');
		expect(codes('% verse\nV: Vocal\n"C"c16-|Z99999|c16|\nV: Ins\nZ|\n')).toContain('too-long');
	});

	it('survives anything', () => {
		for (const text of [
			'',
			'\n\n',
			'hello',
			'"""',
			'K:\nM:\nL:0\nQ:\nZ99999|',
			'|||[[[]]]',
			'^^',
			'V:'
		])
			expect(() => checkScore(text)).not.toThrow();
		expect(readScore('').sections).toEqual([]);
		expect(readScore('').problems.map((p) => p.code)).toContain('no-music');
		// Every cut of a real score
		for (let i = 0; i < PLANNED.length; i += 7)
			expect(() => writeScore(readScore(PLANNED.slice(0, i)))).not.toThrow();
	});

	it('knows meters by name and number', () => {
		expect(parseMeter('C')?.meter).toEqual(four);
		expect(parseMeter('2/2')).toEqual({ meter: four, beats: 4 });
		expect(parseMeter('12/8')).toEqual({ meter: { beats: 12, unit: 8 }, beats: 6 });
		expect(['4', '0/4', '4/3', ''].map(parseMeter)).toEqual([null, null, null, null]);
	});
});
