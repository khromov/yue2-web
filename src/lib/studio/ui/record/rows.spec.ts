import { describe, expect, it } from 'vitest';
import { project, section } from '../../audio/test-project';
import { measureLyrics } from '../../lyrics/meter';
import type { Note, Section } from '../../model';
import { barNumber, layWords, promptRows, rowAt, shareOf, sungBy } from './rows';

const song = (...sections: Section[]) => project([], [], { sections, tempo: 104 });
const rows = (p: ReturnType<typeof song>, tunes?: Note[][]) =>
	promptRows(p, measureLyrics(p), tunes);
const text = (row: { words: { text: string }[] }) => row.words.map((w) => w.text).join('');
const notes = (...starts: number[]): Note[] =>
	starts.map((start) => ({ start, length: 0.5, pitch: 60, velocity: 0.8 }));

const VERSE = [
	'The last bus hums along the bay',
	'The window turns the town to grey',
	'I keep your letter in my coat',
	'A paper moon, a paper boat'
];

describe('rows to sing from', () => {
	it('cover the song without a gap, a line or four bars each', () => {
		const p = song(
			section(6, { kind: 'intro' }),
			section(8, { lyrics: VERSE.join('\n') }),
			section(4, { kind: 'outro' })
		);
		const all = rows(p);
		expect(all.map((r) => [r.from, r.to])).toEqual([
			[0, 16],
			[16, 24],
			[24, 32],
			[32, 40],
			[40, 48],
			[48, 56],
			[56, 72]
		]);
		expect(all.map(text)).toEqual(['', '', ...VERSE, '']);
		expect(all.map((r) => r.first)).toEqual([true, false, true, false, false, false, true]);
		expect(all.map((r) => r.section)).toEqual([0, 0, 1, 1, 1, 1, 2]);
		expect(all[2].bars).toEqual([24, 28]);
	});

	it('have the chords that sound over them, cut at their ends', () => {
		const chords = [
			{ chord: 'Am', beats: 6 },
			{ chord: '', beats: 2 },
			{ chord: 'F', beats: 8 }
		];
		const [one, two] = rows(song(section(4, { lyrics: VERSE.slice(0, 2).join('\n'), chords })));
		expect(one.chords).toEqual([{ chord: 'Am', from: 0, to: 6 }]);
		expect(two.chords).toEqual([{ chord: 'F', from: 8, to: 16 }]);
		// one held over both is in both
		const held = rows(
			song(
				section(4, {
					lyrics: VERSE.slice(0, 2).join('\n'),
					chords: [{ chord: 'C', beats: 16 }]
				})
			)
		);
		expect(held.map((r) => r.chords[0])).toEqual([
			{ chord: 'C', from: 0, to: 8 },
			{ chord: 'C', from: 8, to: 16 }
		]);
	});

	it('say when a word is sung only where there is a tune', () => {
		const p = song(
			section(2, { kind: 'intro' }),
			section(4, { lyrics: 'Hold the line\nLet it go' })
		);
		expect(rows(p).flatMap((r) => r.words.map((w) => w.at))).toEqual(Array(6).fill(null));
		const [, one, two] = rows(p, [[], notes(0, 1, 2, 8, 9, 10)]);
		expect(one.words).toEqual([
			{ text: 'Hold ', at: 8 },
			{ text: 'the ', at: 9 },
			{ text: 'line', at: 10 }
		]);
		expect(two.words.map((w) => w.at)).toEqual([16, 17, 18]);
	});

	it('begin at the bar a pick-up leads to, and leave the band its bars before the first line', () => {
		const lyrics = 'Hold the line\nLet it go';
		// bar 3 is the first one sung, the second line sets off a beat before bar 5
		const all = rows(song(section(8, { lyrics })), [notes(8, 9, 10, 15.5, 16, 17)]);
		expect(all.map((r) => [r.from, r.to, text(r)])).toEqual([
			[0, 8, ''],
			[8, 16, 'Hold the line'],
			[16, 32, 'Let it go']
		]);
	});

	it('still give every line a row where there are more lines than bars', () => {
		const lyrics = Array.from({ length: 6 }, (_, i) => `Line ${i} is here`).join('\n');
		const all = rows(song(section(2, { lyrics })));
		expect(all.filter((r) => r.words.length).length).toBeGreaterThanOrEqual(4);
		for (const [i, r] of all.entries()) {
			expect(r.to).toBeGreaterThan(r.from);
			if (i) expect(r.from).toBeCloseTo(all[i - 1].to);
		}
		expect(all.at(-1)!.to).toBe(8);
	});

	it('leave out tags, and keep words in brackets without a place of their own', () => {
		const p = song(section(2, { lyrics: '[Softly]\nCome back (come back)' }));
		const [row] = rows(p, [notes(0, 1)]);
		expect(text(row)).toBe('Come back (come back)');
		expect(row.words.map((w) => w.at)).toEqual([0, 1, null, null]);
	});
});

describe('finding a place', () => {
	const all = [{ from: 0 }, { from: 8 }, { from: 16 }];
	it('is the row a beat is in', () => {
		expect([0, 7.9, 8, 100].map((b) => rowAt(all, b))).toEqual([0, 0, 1, 2]);
		expect(rowAt([], 3)).toBe(-1);
	});
	it('and how far into it', () => {
		expect([4, 8, 10, 20].map((b) => shareOf({ from: 8, to: 12 }, b))).toEqual([0, 0, 0.5, 1]);
		expect(barNumber(20, 16, { beats: 4, unit: 4 })).toBe(2);
	});
});

describe('the words of a line', () => {
	const row = { from: 0, to: 8 };
	const w = (at: number | null, width = 50) => ({ at, width });

	it('stand where they are sung', () => {
		expect(layWords([w(0), w(2), w(6)], row, 400)).toEqual({ x: [0, 100, 300], scale: 1 });
	});

	it('push each other along, and back from the end', () => {
		expect(layWords([w(0, 120), w(1), w(7.5, 80)], row, 400).x).toEqual([0, 120, 320]);
		expect(layWords([w(6, 100), w(7, 100)], row, 400).x).toEqual([200, 300]);
	});

	it('follow each other where nobody knows, and shrink when the line is too long', () => {
		expect(layWords([w(null), w(null)], row, 400).x).toEqual([0, 50]);
		const long = layWords([w(null, 300), w(null, 500)], row, 400);
		expect(long).toEqual({ x: [0, 150], scale: 0.5 });
	});

	it('are sung one after the other', () => {
		const words = [
			{ text: 'a', at: 0 },
			{ text: 'b', at: 1 },
			{ text: '(c)', at: null },
			{ text: 'd', at: 3 }
		];
		expect([-1, 0, 2.9, 3].map((b) => sungBy(words, b))).toEqual([0, 1, 2, 4]);
	});
});
