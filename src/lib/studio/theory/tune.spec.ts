import { describe, expect, it } from 'vitest';
import { beatsPerBar, type Meter, type Note, type Section, type SectionKind } from '../model';
import { chordClasses, nearestChord } from './chords';
import { checkScore } from './check';
import { keyOf, scaleClasses } from './keys';
import { bandScore, writeScore } from './score';
import { chordAt } from './spans';
import { guideTunes, voiceOf, type TuneSong } from './tune';

const FOUR: Meter = { beats: 4, unit: 4 };

let made = 0;
function section(
	kind: SectionKind,
	bars: number,
	chords: string,
	lyrics: string,
	over: Partial<Section> = {}
): Section {
	const names = chords.split(' ').filter(Boolean);
	return {
		id: `s${made++}`,
		kind,
		bars,
		// one a bar in 4/4, played over again
		chords: Array.from({ length: bars }, (_, i) => ({
			chord: names[i % names.length] ?? '',
			beats: 4
		})),
		lyrics,
		melody: [],
		strength: null,
		...over
	};
}

const VERSE = `The harbour lights are low tonight
The boats are sleeping side by side
I count the stars above the bay
And wonder if you lost your way`;
const CHORUS = `So come back home to me
Across the silver sea
I kept a light for you
The whole night through`;

const song = (sections: Section[], over: Partial<TuneSong> = {}): TuneSong => ({
	tempo: 92,
	meter: FOUR,
	key: 'G',
	style: 'indie rock, warm female vocal, drums, electric bass',
	sections,
	...over
});
const rock = () =>
	song([
		section('intro', 2, 'G D', ''),
		section('verse', 8, 'G D Em C G D C D', VERSE),
		section('chorus', 8, 'C G D Em C G D D', CHORUS),
		section('outro', 4, 'C D G G', '')
	]);

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1);
const pitches = (notes: readonly Note[]) => notes.map((n) => n.pitch);
const mean = (of: number[]) => of.reduce((a, b) => a + b, 0) / of.length;
const endOf = (n: Note) => n.start + n.length;

/** The steps inside lines, which are parted by a rest. */
const steps = (notes: readonly Note[]) =>
	notes
		.slice(1)
		.flatMap((n, i) => (n.start > endOf(notes[i]) + 0.4 ? [] : [n.pitch - notes[i].pitch]));

/** What any tune must be, whatever it was made from. */
function expectSingable(p: TuneSong, tunes: Note[][]) {
	const score = bandScore({
		...p,
		sections: p.sections.map((s, i) => (tunes[i].length ? { ...s, melody: tunes[i] } : s))
	});
	expect(checkScore(writeScore(score)).filter((x) => x.code !== 'no-music')).toEqual([]);
	const { low, high } = voiceOf(p.style);
	for (const [i, notes] of tunes.entries()) {
		let end = 0;
		for (const n of notes) {
			expect(n.start).toBeGreaterThanOrEqual(end);
			expect(n.length).toBeGreaterThanOrEqual(0.25);
			for (const at of [n.start, n.length]) expect(at * 4).toBe(Math.round(at * 4));
			expect(n.pitch).toBeGreaterThanOrEqual(low);
			expect(n.pitch).toBeLessThanOrEqual(high);
			end = endOf(n);
		}
		expect(end).toBeLessThanOrEqual(p.sections[i].bars * beatsPerBar(p.meter));
		if (notes.length)
			expect(Math.max(...pitches(notes)) - Math.min(...pitches(notes))).toBeLessThanOrEqual(13);
	}
}

describe('a guide tune', () => {
	it('has a note for each syllable, and air after each line', () => {
		const p = rock();
		for (const seed of SEEDS) {
			const tunes = guideTunes(p, seed);
			expectSingable(p, tunes);
			expect(tunes.map((t) => t.length)).toEqual([0, 32, 22, 0]);
			// four lines of eight on two bars each
			for (let line = 1; line < 4; line++) {
				const [last, first] = tunes[1].slice(8 * line - 1, 8 * line + 1);
				expect(first.start).toBeGreaterThanOrEqual(8 * line);
				expect(first.start - endOf(last)).toBeGreaterThanOrEqual(0.5);
			}
		}
	});

	it('is on the chord where it counts, and goes by steps', () => {
		const p = rock();
		const on = { bar: [0, 0], beat: [0, 0] };
		const all: number[] = [];
		for (const seed of SEEDS)
			for (const [i, notes] of guideTunes(p, seed).entries()) {
				for (const n of notes) {
					if (n.start % 1) continue;
					const { chord } = nearestChord(chordAt(p.sections[i].chords, n.start))!;
					const count = n.start % 4 ? on.beat : on.bar;
					count[0] += chordClasses(chord).includes(n.pitch % 12) ? 1 : 0;
					count[1]++;
				}
				all.push(...steps(notes));
			}
		expect(on.bar[0] / on.bar[1]).toBeGreaterThan(0.97);
		expect(on.beat[0] / on.beat[1]).toBeGreaterThan(0.85);
		const share = (test: (step: number) => boolean) => all.filter(test).length / all.length;
		expect(share((s) => Math.abs(s) <= 2)).toBeGreaterThan(0.7);
		// a tune, not one note
		expect(share((s) => s === 0)).toBeLessThan(0.45);
		expect(Math.max(...all.map(Math.abs))).toBeLessThanOrEqual(7);
	});

	it('puts stressed syllables on the beats, and light words before them', () => {
		// the HAR-bour LIGHTS are LOW to-NIGHT
		const strong = [1, 3, 5, 7];
		const p = rock();
		const onBeat = SEEDS.map((seed) => {
			const line = guideTunes(p, seed)[1].slice(0, 8);
			return strong.filter((i) => line[i].start % 1 === 0).length;
		});
		expect(mean(onBeat)).toBeGreaterThan(3.3);
	});

	it('is higher in a chorus, and ends at home', () => {
		const p = rock();
		p.sections[2] = section('chorus', 8, 'C G D Em C G D G', CHORUS);
		for (const seed of SEEDS) {
			const [, verse, chorus] = guideTunes(p, seed);
			const lift = mean(pitches(chorus)) - mean(pitches(verse));
			expect(lift).toBeGreaterThan(1);
			expect(lift).toBeLessThan(7);
			expect(chorus.at(-1)!.pitch % 12).toBe(7);
		}
	});

	it('has one shape for lines that answer each other', () => {
		const p = rock();
		for (const seed of SEEDS) {
			const [, verse] = guideTunes(p, seed);
			const line = (i: number) =>
				verse.slice(8 * i, 8 * i + 8).map((n) => [n.start - 8 * i, n.length, n.pitch]);
			// G D and G D
			expect(line(2)).toEqual(line(0));
			// Em C and C D: the same rhythm at least
			expect(line(3).map((n) => n[0])).toEqual(line(1).map((n) => n[0]));
		}
		const same = song([
			section(
				'chorus',
				8,
				'C G C G',
				'Hold on tonight\nLet it all go\nHold on tonight\nLet it all go'
			)
		]);
		const [notes] = guideTunes(same, 3);
		const half = notes.length / 2;
		expect(pitches(notes.slice(half, half + 4))).toEqual(pitches(notes.slice(0, 4)));
	});

	it('is one for all choruses, and for a second verse with other words', () => {
		const p = rock();
		const [, verse, chorus] = p.sections;
		const other = section('verse', 8, 'G D Em C G D C D', VERSE.replace('I count', 'We name'));
		const longer = section(
			'verse',
			8,
			'G D Em C G D C D',
			VERSE.replace('The boats', 'And all the boats')
		);
		p.sections = [verse, chorus, other, { ...chorus, id: 'again' }, longer];
		for (const seed of SEEDS) {
			const tunes = guideTunes(p, seed);
			expect(tunes[3]).toEqual(tunes[1]);
			expect(tunes[2]).toEqual(tunes[0]);
			expect(tunes[4]).toHaveLength(tunes[0].length + 2);
			// all but the line that is longer
			const rest = (notes: Note[]) => notes.filter((n) => n.start < 8 || n.start >= 16);
			expect(rest(tunes[4])).toEqual(rest(tunes[0]));
		}
	});

	it('is the same for a seed and another for another', () => {
		const p = rock();
		const all = SEEDS.map((seed) => JSON.stringify(guideTunes(p, seed)));
		expect(all[4]).toBe(JSON.stringify(guideTunes(rock(), 5)));
		expect(new Set(all).size).toBe(SEEDS.length);
		// seeds of the music are any 31 bits
		expectSingable(p, guideTunes(p, 2 ** 31 - 1));
	});

	it('is for sections that are sung and have none', () => {
		const melody = [{ start: 0, length: 1, pitch: 67, velocity: 1 }];
		const p = song([
			section('verse', 2, 'G', '[Guitar solo]'),
			section('lead', 2, 'G', 'words nobody sings'),
			section('verse', 2, 'G', 'Hold on tonight', { melody }),
			section('intro', 2, 'G', '\n \n'),
			section('bridge', 2, 'G', '(ooh, ooh)')
		]);
		expect(guideTunes(p).map((t) => t.length)).toEqual([0, 0, 0, 0, 2]);
		expect(guideTunes(song([]))).toEqual([]);
	});
});

describe('where the person has written one verse', () => {
	const at = (start: number, length: number, pitch: number): Note => ({
		start,
		length,
		pitch,
		velocity: 1
	});
	// eight notes a line, dotted, around D
	const melody = [0, 1, 2, 3].flatMap((line) =>
		[74, 72, 71, 69, 71, 72, 74, 71].map((pitch, i) => at(8 * line + 0.75 * i, 0.75, pitch))
	);

	it('the others follow its tune, also those before it', () => {
		const words = VERSE.replace('I count', 'We name');
		const chords = 'G D Em C G D C D';
		const p = song([
			section('verse', 8, chords, words),
			section('chorus', 8, 'C G D Em', CHORUS),
			section('verse', 8, chords, VERSE, { melody }),
			section('verse', 8, 'Em D C D', words)
		]);
		const [first, chorus, none, last] = guideTunes(p, 4);
		expect(none).toEqual([]);
		expect(first.map((n) => [n.start, n.length, n.pitch])).toEqual(
			melody.map((n) => [n.start, n.length, n.pitch])
		);
		// under other chords the rhythm stays, and the notes as near as they go
		expect(last.map((n) => n.start)).toEqual(melody.map((n) => n.start));
		expect(mean(last.map((n, i) => Math.abs(n.pitch - melody[i].pitch)))).toBeLessThan(2.5);
		expect(mean(pitches(chorus))).toBeGreaterThan(mean(pitches(melody)) + 1);
	});

	it('the others have its rhythm to the hair, played off the grid as it may be', () => {
		const played = melody.map((n) => ({ ...n, start: n.start + 0.07, length: 0.6 }));
		const chords = 'G D Em C G D C D';
		const p = song([
			section('verse', 8, chords, VERSE, { melody: played }),
			section('verse', 8, 'Em C', VERSE.replace('I count', 'We name'))
		]);
		const notes = guideTunes(p)[1];
		notes.forEach((n, i) => {
			expect(n.start).toBeCloseTo(played[i].start, 9);
			expect(n.length).toBeCloseTo(0.6, 9);
		});
		expect(pitches(notes)).not.toEqual(pitches(played));
	});

	it('leaves it where it is, however low it lies', () => {
		const low = melody.map((n) => ({ ...n, pitch: n.pitch - 12 }));
		const chords = 'G D Em C G D C D';
		const p = song([
			section('verse', 8, chords, VERSE, { melody: low }),
			section('verse', 8, chords, VERSE.replace('I count', 'We name'))
		]);
		expect(pitches(guideTunes(p)[1])).toEqual(pitches(low));
		p.sections[1] = section('verse', 8, 'Em D C D', VERSE.replace('I count', 'We name'));
		const under = pitches(guideTunes(p)[1]);
		expect(Math.max(...under)).toBeLessThan(66);
	});

	it('goes as far up and down as it does', () => {
		const wide = [0, 1, 2, 3].flatMap((line) =>
			[62, 64, 67, 71, 74, 79, 81, 79].map((pitch, i) => at(8 * line + 0.5 * i, 0.5, pitch))
		);
		const p = song([
			section('verse', 8, 'G D', VERSE, { melody: wide }),
			section('verse', 8, 'D G', VERSE.replace('I count', 'We name'))
		]);
		const notes = pitches(guideTunes(p)[1]);
		expect(Math.min(...notes)).toBeLessThanOrEqual(64);
		expect(Math.max(...notes)).toBeGreaterThanOrEqual(80);
	});

	it('stays by it also with another number of lines', () => {
		for (const pitch of [40, 95]) {
			const far = melody.map((n) => ({ ...n, pitch: n.pitch - 72 + pitch }));
			const p = song([
				section('verse', 8, 'G D', VERSE, { melody: far }),
				section('verse', 8, 'G D', VERSE.split('\n').slice(1).join('\n')),
				section('chorus', 8, 'C G', CHORUS)
			]);
			const [, verse, chorus] = guideTunes(p).map(pitches);
			expect(verse).toHaveLength(24);
			expect(Math.abs(mean(verse) - pitch)).toBeLessThan(4);
			// a chorus has a voice of its own to be sung by
			const { low, high } = voiceOf(p.style);
			for (const n of chorus) expect(n >= low && n <= high).toBe(true);
		}
	});

	it('has it note for note where the words come again, also what is sung over one syllable', () => {
		const rich = Array.from({ length: 30 }, (_, i) => at(i, 1, 67 + (i % 5)));
		const p = song([
			section('chorus', 8, 'C G D Em', CHORUS, { melody: rich }),
			section('chorus', 8, 'C G D Em', CHORUS)
		]);
		expect(pitches(guideTunes(p)[1])).toEqual(pitches(rich));
	});

	it('gives the lines their own places where the other’s are too small for them', () => {
		const [long, short] = ['The harbour lights are low tonight', 'So come home'];
		// three bars for the long line, and one for the short
		const tune = [
			...Array.from({ length: 8 }, (_, i) => at(i, 1, 71)),
			...[12, 13, 14].map((start) => at(start, 1, 72))
		];
		const p = song([
			section('verse', 4, 'G', `${long}\n${short}`, { melody: tune }),
			section('verse', 4, 'G', `${short}\n${long}`)
		]);
		const notes = guideTunes(p)[1];
		expect(notes).toHaveLength(11);
		expect(notes[3].start).toBeLessThan(11);
	});
});

describe('any song', () => {
	const LYRICS = {
		en: [VERSE, CHORUS],
		sv: [
			'Vi gick längs stranden när solen gick ner\nOch vågorna sjöng att du inte finns mer',
			'Kom hem, kom hem\nTill ljuset igen'
		],
		uk: [
			'Вечір над містом, ліхтарі горять\nКроки по бруку до світла летять',
			'Не йди, не йди\nЩе трохи зі мною'
		]
	};

	it('gets one that can be sung, in every meter, tempo, key and language', () => {
		const meters: Meter[] = [
			FOUR,
			{ beats: 3, unit: 4 },
			{ beats: 6, unit: 8 },
			{ beats: 7, unit: 8 },
			{ beats: 2, unit: 4 }
		];
		for (const [i, meter] of meters.entries())
			for (const tempo of [60, 128, 180])
				for (const [verse, chorus] of Object.values(LYRICS)) {
					const beats = beatsPerBar(meter);
					const chords = ['F#m', 'D', 'A', 'E7', 'C#', 'Bdim', 'Dmaj7', 'Esus4'].map((chord) => ({
						chord,
						beats
					}));
					const p = song(
						[
							section('verse', 8, '', verse, { chords }),
							section('chorus', 8, '', chorus, { chords })
						],
						{ meter, tempo, key: 'F#m', style: ['male vocal', 'soprano', 'techno'][i % 3] }
					);
					const tunes = guideTunes(p, tempo + i);
					expectSingable(p, tunes);
					for (const t of tunes) expect(t.length).toBeGreaterThanOrEqual(6);
				}
	});

	it('gives up syllables where there is no room, the light ones first', () => {
		const p = song([section('verse', 1, 'G', VERSE), section('chorus', 1, 'G', CHORUS.repeat(5))]);
		const tunes = guideTunes(p);
		expectSingable(p, tunes);
		expect(tunes[0].length).toBeGreaterThan(8);
		expect(tunes[0].length).toBeLessThanOrEqual(16);
		// of twenty lines in four beats a word each
		expect(tunes[1].length).toBeGreaterThan(8);
	});

	it('stays in the key where no chords are, and takes the notes of those that aren’t in it', () => {
		const bare = song([section('verse', 8, '', VERSE)], { key: 'Am' });
		const scale = scaleClasses(keyOf('Am'));
		const outside = (p: TuneSong) =>
			SEEDS.flatMap((s) => pitches(guideTunes(p, s)[0])).filter((n) => !scale.includes(n % 12));
		expect(outside(bare)).toEqual([]);
		// G# over E, never G beside it
		const major = song([section('verse', 8, 'E', VERSE)], { key: 'Am' });
		const found = SEEDS.flatMap((s) => pitches(guideTunes(major, s)[0])).map((n) => n % 12);
		expect(found).toContain(8);
		expect(found).not.toContain(7);
	});

	it('has notes for words nobody here can count', () => {
		const p = song([section('verse', 4, 'G', 'يا ليل يا عين\nيا ليل')]);
		expect(guideTunes(p)[0].length).toBeGreaterThanOrEqual(5);
	});

	it('lets a voice breathe at a comma', () => {
		const waits = (words: string) => {
			const p = song([section('chorus', 4, 'G', words)]);
			return mean(
				SEEDS.map((seed) => {
					const [notes] = guideTunes(p, seed);
					return notes[2].start - notes[1].start;
				})
			);
		};
		expect(waits('Hold on, we can wait\nLet it go')).toBeGreaterThan(
			waits('Hold on we can wait\nLet it go') + 0.3
		);
	});

	it('leaves air also where the lines are nearly too long', () => {
		// eight syllables a bar
		const p = song([section('verse', 4, 'G D Em C', VERSE)]);
		for (const seed of SEEDS) {
			const [notes] = guideTunes(p, seed);
			expect(notes).toHaveLength(32);
			for (const line of [1, 2, 3])
				expect(notes[8 * line].start - endOf(notes[8 * line - 1])).toBeGreaterThanOrEqual(0.25);
		}
	});

	it('holds no note over a chord it is not in', () => {
		const chords = Array.from({ length: 16 }, (_, i) => ({
			chord: ['C', 'D', 'Em', 'F#dim'][i % 4],
			beats: 2
		}));
		const p = song([section('chorus', 8, '', CHORUS, { chords })]);
		let held = 0;
		for (const seed of SEEDS)
			for (const n of guideTunes(p, seed)[0]) {
				for (let at = Math.floor(n.start / 2) * 2 + 2; at < endOf(n); at += 2) {
					// one that comes just before the change belongs to the next chord
					if (at - n.start >= 0.5) held++;
				}
			}
		expect(held).toBeLessThan(6);
	});
});

describe('the voice', () => {
	it('is the one the style asks for, the first of a duet', () => {
		const middle = (style: string) => voiceOf(style).middle;
		const [woman, man, any] = ['female vocal', 'warm male vocal', 'pop, piano'].map(middle);
		expect(woman).toBeGreaterThan(any);
		expect(any).toBeGreaterThan(man);
		expect(middle('a male rapper, soprano')).toBe(man);
		expect(middle('Woman and man duet')).toBe(woman);
		expect(middle('jazz, tenor saxophone, alto sax')).toBe(any);
	});

	it('hardly moves when it raps', () => {
		const flat = song(rock().sections, { style: 'hip hop, male rap' });
		const far = (p: TuneSong) =>
			mean(SEEDS.flatMap((s) => guideTunes(p, s).flatMap(steps).map(Math.abs)));
		expect(voiceOf(flat.style).rap).toBe(true);
		expect(voiceOf('trap, female vocal').rap).toBe(false);
		expect(far(flat)).toBeLessThan(0.8 * far(rock()));
	});
});
