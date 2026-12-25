import { describe, expect, it } from 'vitest';
import type { Note, Section, SectionKind } from '../model';
import {
	compareLines,
	groupOfTag,
	layOut,
	measureLyrics,
	notesToLines,
	paceOf,
	type LyricsReport
} from './meter';

const FOUR = { beats: 4, unit: 4 } as const;
let nextId = 0;
const section = (
	kind: SectionKind,
	bars: number,
	lyrics: string,
	melody: Note[] = []
): Section => ({
	id: `s${nextId++}`,
	kind,
	bars,
	chords: [],
	lyrics,
	melody,
	strength: null
});
const measure = (sections: Section[], tempo = 100, style = 'pop'): LyricsReport =>
	measureLyrics({ sections, tempo, style, meter: FOUR });
/** A line of so many syllables, and other words every time. */
const line = (n: number, word = 'la') => Array.from({ length: n }, () => word).join(' ');
const note = (start: number, length = 0.5): Note => ({ start, length, pitch: 60, velocity: 1 });

describe('lines against lines', () => {
	it('measures verse and bridge together and every other kind alone', () => {
		const { groups } = compareLines([
			section('verse', 8, [line(8), line(8)].join('\n')),
			section('pre-chorus', 4, line(5)),
			section('chorus', 8, line(6)),
			section('bridge', 8, line(10)),
			section('interlude', 4, '')
		]);
		expect(groups).toEqual([
			{ group: 'verse', lines: 3, usual: 8 },
			{ group: 'pre-chorus', lines: 1, usual: 5 },
			{ group: 'chorus', lines: 1, usual: 6 }
		]);
	});

	it('goes on with the group after an instrumental cue, and follows a pasted section name', () => {
		const [{ lines }] = compareLines([
			section('verse', 8, `${line(8)}\n[Guitar solo]\n${line(8)}\n\n[Chorus]\n${line(4)}`)
		]).sections;
		expect(lines.map((l) => [l.row, l.group])).toEqual([
			[0, 'verse'],
			[2, 'verse'],
			[5, 'chorus']
		]);
	});

	it('knows section names in the three languages, and cues that only mention one', () => {
		const groups: [string, string[]][] = [
			['chorus', ['Final Chorus', 'Refräng', 'Sista refrängen', 'Приспів', 'Фінальний приспів 2x']],
			['verse', ['Verse 1: her', 'Vers 2', 'Stick', 'Куплет 1', 'Last Bridge', 'Брідж']],
			['pre-chorus', ['Pre-Chorus 2', 'Prechorus', 'Brygga', 'Förrefräng', 'Передприспів']],
			['post-chorus', ['Post-Chorus', 'Efterrefräng']],
			['intro', ['Intro', 'Вступ']],
			['outro', ['Outro', 'Кінцівка']]
		];
		for (const [group, tags] of groups)
			expect(tags.map((t) => groupOfTag(`[${t}]`))).toEqual(tags.map(() => group));
		expect(groupOfTag('[Refräng]'.normalize('NFD'))).toBe('chorus');
		const cues = ['Break', 'Break after the chorus', 'Guitar hook', 'Guitar intro', 'Universe'];
		for (const cue of [...cues, 'Mellanspel', 'Програш після приспіву'])
			expect(groupOfTag(`[${cue}]`), cue).toBeNull();
		// "to" in a name is no "to the chorus"
		expect(groupOfTag("[Tom's verse]")).toBe('verse');
	});

	it('gives the difference to the usual length, and a code for it', () => {
		const counts = [8, 8, 9, 10, 14, 4, 8, 6];
		const [{ lines }] = compareLines([
			section('verse', 16, counts.map((n) => line(n)).join('\n'))
		]).sections;
		expect(lines.map((l) => l.usual)).toEqual(counts.map(() => 8));
		expect(lines.map((l) => l.difference)).toEqual([0, 0, 1, 2, 6, -4, 0, -2]);
		expect(lines.map((l) => l.code)).toEqual([
			'fits',
			'fits',
			'fits',
			'slightly-long',
			'too-long',
			'too-short',
			'fits',
			'slightly-short'
		]);
	});

	it('lets a line answer to the same line of another verse', () => {
		const verse = (word: string) => [8, 8, 8, 12].map((n) => line(n, word)).join('\n');
		const [first] = compareLines([
			section('verse', 8, verse('la')),
			section('verse', 8, verse('na'))
		]).sections;
		expect(first.lines[3]).toMatchObject({ usual: 8, difference: 4, partner: 12, code: 'fits' });
	});

	it('does not take a chorus sung again for a second opinion', () => {
		const chorus = [8, 8, 8, 14].map((n) => line(n)).join('\n');
		const [first] = compareLines([
			section('chorus', 8, chorus),
			section('chorus', 8, chorus)
		]).sections;
		expect(first.lines[3]).toMatchObject({ partner: null, code: 'too-long' });
	});

	it('knows long and short lines that take turns', () => {
		const [{ lines }] = compareLines([
			section('verse', 8, [11, 6, 11, 6].map((n) => line(n)).join('\n'))
		]).sections;
		expect(lines.map((l) => l.code)).toEqual(['fits', 'fits', 'fits', 'fits']);
	});

	it('keeps brackets out of the length', () => {
		const [{ lines }] = compareLines([
			section('chorus', 8, `${line(6)} (${line(5)})\n(${line(3)})\n${line(6)}`)
		]).sections;
		expect(lines.map((l) => [l.sung, l.aside, l.usual, l.code])).toEqual([
			[6, 5, 6, 'fits'],
			[0, 3, 6, null],
			[6, 0, 6, 'fits']
		]);
	});

	it('keeps a bracket over two rows out of it as well', () => {
		const [{ lines }] = compareLines([
			section('chorus', 8, 'Hold on to me\n(hold on to me\nhold on to me now)\nHold on to me')
		]).sections;
		expect(lines.map((l) => [l.sung, l.aside, l.usual])).toEqual([
			[4, 0, 4],
			[0, 4, 4],
			[0, 5, 4],
			[4, 0, 4]
		]);
	});
});

describe('pace', () => {
	it('is an eighth a syllable from 80 to 130 BPM, and keeps its seconds outside', () => {
		for (const tempo of [80, 100, 130]) expect(paceOf(tempo).syllable).toBe(0.5);
		expect((paceOf(60).syllable * 60) / 60).toBeCloseTo(0.375);
		expect((paceOf(174).syllable * 60) / 174).toBeCloseTo((0.5 * 60) / 130);
	});

	it('is faster for rap', () => {
		expect(paceOf(90, 'Hip-Hop, a male rapper').syllable).toBe(0.25);
		expect(paceOf(90, 'trap soul, wrapped in reverb').syllable).toBe(0.5);
	});
});

describe('lines on bars', () => {
	it('lays lines on phrases all alike and leaves the rest at the end', () => {
		expect(layOut([5, 5, 6, 5], 8, 4).map((s) => s.start)).toEqual([0, 8, 16, 24]);
		expect(layOut([5, 5, 5], 8, 4).map((s) => s.start)).toEqual([0, 8, 16]);
		expect(layOut([3, 3, 3, 3], 4, 4).map((s) => s.start)).toEqual([0, 4, 8, 12]);
	});

	it('gives a longer line more bars where they are there', () => {
		expect(layOut([3, 3, 6, 6], 6, 4)).toEqual([
			{ start: 0, length: 4 },
			{ start: 4, length: 4 },
			{ start: 8, length: 8 },
			{ start: 16, length: 8 }
		]);
	});

	it('never starts a line off the beat of a waltz', () => {
		for (const { start } of layOut([1, 1, 1, 1], 4, 3)) expect(start % 3).toBe(0);
		// 6/8 has a beat in the middle of the bar, 3/4 has none
		expect(layOut([1, 1, 1, 4], 3, 3, 1.5).map((s) => s.start)).toEqual([0, 1.5, 3, 4.5]);
		expect(layOut([1, 1, 1, 4], 3, 3).map((s) => s.start)).toEqual([0, 1, 2, 3]);
	});

	it('uses the bars there are before it calls a line too long', () => {
		// Eight in twelve bars go on a bar and a half each
		expect(layOut(Array(8).fill(5.5), 12, 4).map((s) => s.start)).toEqual([
			0, 6, 12, 18, 24, 30, 36, 42
		]);
		// One long line among short ones takes the room they leave
		expect(layOut([1.5, 1.5, 1.5, 10.5], 4, 4)).toEqual([
			{ start: 0, length: 1.5 },
			{ start: 1.5, length: 1.5 },
			{ start: 3, length: 1.5 },
			{ start: 4.5, length: 10.5 }
		]);
	});

	it('makes only the long lines pay when there is too little room', () => {
		expect(layOut([2, 12, 2, 6], 4, 4).map((s) => s.length)).toEqual([2, 6, 2, 6]);
	});

	it('gives every line what it needs whenever the bars hold them all', () => {
		// Any mix will do: a fixed walk through sizes, bars and meters
		let seed = 7;
		const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
		for (let round = 0; round < 500; round++) {
			const needs = Array.from({ length: 1 + next(9) }, () => 0.75 + next(24) * 0.45);
			const [barBeats, beat] = [
				[4, 1],
				[3, 1],
				[3, 1.5],
				[2, 1]
			][next(4)];
			const total = needs.reduce((a, b) => a + b, 0);
			const bars = 1 + next(Math.ceil(total / barBeats) * 2);
			const slots = layOut(needs, bars, barBeats, beat);
			let end = 0;
			for (const slot of slots) {
				expect(slot.start).toBeCloseTo(end);
				end = slot.start + slot.length;
			}
			expect(end).toBeLessThanOrEqual(bars * barBeats + 1e-6);
			const cramped = slots.filter((s, i) => s.length < needs[i] - 1e-6);
			expect(cramped.length > 0).toBe(total > bars * barBeats + 1e-6);
		}
	});
});

describe('a section', () => {
	const verse = (bars: number, ...counts: number[]) =>
		measure([section('verse', bars, counts.map((n) => line(n)).join('\n'))]).sections[0].fit!;

	it('fits: four lines of eight in eight bars at 100 BPM', () => {
		const fit = verse(8, 8, 8, 8, 8);
		expect(fit).toMatchObject({ by: 'pace', code: 'fits', room: 32, needs: 18 });
		// 18 beats go into five bars; it has eight and may keep them
		expect(fit.bars).toEqual({ now: 8, least: 5, suit: 8 });
		expect(fit.lines.map((l) => l.start)).toEqual([0, 8, 16, 24]);
		expect(fit.lines[1].beats).toEqual([8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5]);
	});

	it('is too long for half the bars, and says how many would do', () => {
		const fit = verse(4, 12, 12, 12, 12);
		expect(fit.code).toBe('too-long');
		expect(fit.bars).toEqual({ now: 4, least: 7, suit: 8 });
		// Hurried into its bar, not run over it
		expect(Math.max(...fit.lines[0].beats)).toBeLessThan(4);
	});

	it('is a little long where a line can be hurried', () => {
		const fit = verse(4, 7, 8, 7, 7);
		expect(fit.lines.map((l) => l.code)).toEqual(['fits', 'slightly-long', 'fits', 'fits']);
		expect(fit.code).toBe('slightly-long');
	});

	it('is short when the words end long before the bars', () => {
		expect(verse(16, 6, 6)).toMatchObject({ code: 'short', bars: { now: 16, least: 2, suit: 2 } });
	});

	it('fits where the bars hold the lines, on phrases or not', () => {
		expect(verse(12, ...Array<number>(8).fill(10))).toMatchObject({
			code: 'fits',
			bars: { now: 12, least: 11, suit: 12 }
		});
		expect(verse(9, 11, 11, 11, 11, 11).code).toBe('fits');
		const uneven = verse(8, 2, 2, 2, 2, 2, 2, 2, 20);
		expect(uneven.lines.map((l) => l.code)).toEqual(uneven.lines.map(() => 'fits'));
	});

	it('suggests fewer bars to words that are lost in theirs, never more', () => {
		const calls = (bars: number, count: number, tempo = 100, style = '') =>
			measure([section('verse', bars, Array(count).fill('Hey').join('\n'))], tempo, style)
				.sections[0].fit!;
		expect(calls(7, 5)).toMatchObject({ code: 'short', bars: { now: 7, suit: 4 } });
		expect(calls(5, 5, 90, 'rap')).toMatchObject({ code: 'short', bars: { now: 5, suit: 4 } });
		expect(calls(2, 1)).toMatchObject({ code: 'short', bars: { now: 2, suit: 1 } });
		// Five bars of 3/4 would do; the usual eight are more than there are
		const [waltz] = measureLyrics({
			sections: [section('verse', 7, Array(5).fill('Hey').join('\n'))],
			tempo: 90,
			style: 'rap',
			meter: { beats: 3, unit: 4 }
		}).sections;
		expect(waltz.fit).toMatchObject({ code: 'short', bars: { now: 7, suit: 5 } });
		// One word in one bar is as short as it gets
		expect(calls(1, 1, 90, 'rap')).toMatchObject({ code: 'fits', bars: { now: 1, suit: 1 } });
		for (let bars = 1; bars < 40; bars++)
			for (let count = 1; count < 9; count++) {
				const { code, bars: b } = calls(bars, count);
				if (code === 'short') expect(b.suit).toBeLessThan(bars);
				else if (code === 'fits') expect(b.suit).toBe(bars);
				else expect(b.suit).toBeGreaterThan(bars);
			}
	});

	it('takes the bars it suggests', () => {
		for (const counts of [[9, 5, 13, 7], [20], [3, 3], [14, 14, 14, 14, 14], [30, 2, 2]]) {
			const { bars } = verse(1, ...counts);
			expect(verse(bars.least, ...counts).lines.map((l) => l.code)).not.toContain('slightly-long');
			expect(verse(bars.least, ...counts).code).not.toBe('too-long');
			expect(['fits', 'short']).toContain(verse(bars.suit, ...counts).code);
			if (bars.least > 1) expect(verse(bars.least - 1, ...counts).code).toMatch(/long/);
		}
	});

	it('needs more bars in a faster song than a slow one', () => {
		const at = (tempo: number) =>
			measure([section('verse', 1, line(16))], tempo).sections[0].fit!.needs;
		expect(at(174)).toBeGreaterThan(at(100));
		expect(at(60)).toBeLessThan(at(100));
	});

	it('has no fit without words, and lets brackets fill a section of their own', () => {
		const { sections } = measure([
			section('interlude', 4, ''),
			section('outro', 2, '(ooh ooh ooh)'),
			section('chorus', 4, `${line(6)}\n(ooh ooh)`)
		]);
		expect(sections[0].fit).toBeNull();
		expect(sections[1].fit!.lines).toMatchObject([{ syllables: 3 }]);
		expect(sections[2].fit!.lines.map((l) => l.row)).toEqual([0]);
	});
});

describe('a written melody', () => {
	/** Eighths from a beat on, the last one held. */
	const phrase = (from: number, count: number) =>
		Array.from({ length: count }, (_, i) => note(from + i / 2, i === count - 1 ? 1.5 : 0.5));

	it('parts at the rests, not at the count', () => {
		// 6 notes, a rest, 8 notes; the lines have 8 and 7
		const starts = [...phrase(0, 6), ...phrase(8, 8)].map((n) => n.start);
		expect(notesToLines(starts, [8, 7])).toEqual([0, 6, 14]);
	});

	it('parts by the count where nothing rests', () => {
		const starts = Array.from({ length: 12 }, (_, i) => i / 2);
		expect(notesToLines(starts, [5, 7])).toEqual([0, 5, 12]);
	});

	it('measures by its notes instead of the pace', () => {
		const melody = [...phrase(1, 8), ...phrase(8, 5)];
		const fit = measure([section('verse', 4, `${line(8)}\n${line(8)}`, melody)]).sections[0].fit!;
		expect(fit).toMatchObject({ by: 'melody', code: 'too-long' });
		expect(fit.lines).toMatchObject([
			{ start: 1, notes: 8, syllables: 8, code: 'fits', needs: 5 },
			{ start: 8, notes: 5, syllables: 8, code: 'too-long' }
		]);
		expect(fit.lines[0].beats).toEqual(melody.slice(0, 8).map((n) => n.start));
	});

	it('takes syllables held over several notes, up to a point', () => {
		const fit = (syllables: number, notes: number) =>
			measure([section('verse', 4, line(syllables), phrase(0, notes))]).sections[0].fit!.code;
		expect(fit(6, 9)).toBe('fits');
		expect(fit(4, 14)).toBe('short');
		expect(fit(9, 8)).toBe('slightly-long');
	});

	it('needs the bars its notes have', () => {
		const fit = measure([section('verse', 2, line(4), phrase(8, 4))]).sections[0].fit!;
		expect(fit).toMatchObject({ code: 'too-long', bars: { now: 2, least: 3, suit: 4 } });
		expect(fit.lines).toMatchObject([{ start: 8, room: 0, notes: 4, code: 'too-long' }]);
	});

	it('does not fit when its bars are cut under the tune', () => {
		const tune = [0, 8, 16, 24].flatMap((from) => phrase(from, 8));
		const cut = (bars: number) =>
			measure([section('verse', bars, Array(4).fill(line(8)).join('\n'), tune)]).sections[0].fit!;
		expect(cut(8)).toMatchObject({ code: 'fits', bars: { now: 8, least: 7, suit: 8 } });
		expect(cut(4)).toMatchObject({ code: 'too-long', bars: { now: 4, least: 7, suit: 8 } });
		expect(cut(4).lines.map((l) => [l.code, l.room])).toEqual([
			['fits', 8],
			['fits', 8],
			['too-long', 0],
			['too-long', 0]
		]);
	});

	it('is a little long with one note past the end, and lets the last one ring over it', () => {
		const code = (from: number) =>
			measure([section('verse', 2, line(8), phrase(from, 8))]).sections[0].fit!;
		expect(code(4.5)).toMatchObject({ code: 'slightly-long', bars: { least: 3, suit: 4 } });
		expect(code(4)).toMatchObject({ code: 'fits', bars: { least: 2, suit: 2 } });
	});
});
