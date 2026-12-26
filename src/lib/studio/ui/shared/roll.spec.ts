import { describe, expect, it } from 'vitest';
import type { Note } from '../../model';
import {
	add,
	addAfter,
	dragged,
	inKey,
	isOneVoice,
	join,
	move,
	neighbour,
	notesIn,
	remove,
	rowsFor,
	split,
	strays,
	stretch,
	toGrid,
	toKey
} from './roll';
import { keyOf } from '../../theory/keys';

const n = (start: number, length: number, pitch = 60): Note => ({
	start,
	length,
	pitch,
	velocity: 0.8
});
const line = [n(0, 1, 60), n(1, 1, 62), n(2, 2, 64), n(5, 1, 65)];
const short = (notes: readonly Note[]) => notes.map((x) => [x.start, x.length, x.pitch]);
const one = { from: 0, to: 8, one: true };

describe('moving', () => {
	it('takes all that are chosen by the same, and the others make room', () => {
		const { notes, chosen } = move(line, [0, 1], { beats: 1.5, semitones: 2 }, one);
		expect(short(notes)).toEqual([
			[1.5, 1, 62],
			[2.5, 1, 64],
			[3.5, 0.5, 64],
			[5, 1, 65]
		]);
		expect(chosen).toEqual([0, 1]);
		expect(short(line)[0]).toEqual([0, 1, 60]);
	});

	it('stops at the roll’s ends, keeping the shape', () => {
		expect(short(move(line, [2, 3], { beats: 9 }, one).notes)).toEqual([
			[0, 1, 60],
			[1, 1, 62],
			[4, 2, 64],
			[7, 1, 65]
		]);
		expect(move(line, [1], { beats: -5 }, one).notes[0].start).toBe(0);
		expect(move([n(0, 1, 126)], [0], { semitones: 12 }, one).notes[0].pitch).toBe(127);
	});

	it('stays inside what the notes may use', () => {
		const inside = { from: 1, to: 6, one: true };
		expect(move([n(2, 1)], [0], { beats: -5 }, inside).notes[0].start).toBe(1);
		expect(move([n(2, 1)], [0], { beats: 9 }, inside).notes[0].start).toBe(5);
		expect(add([], { beat: 0.2, pitch: 60 }, { ...inside, grid: 0.5 }).notes[0].start).toBe(1);
	});

	it('leaves chords whole where notes may sound together', () => {
		const chord = [n(0, 2, 60), n(0, 2, 64), n(2, 2, 67)];
		const { notes } = move(chord, [2], { beats: -2 }, { from: 0, to: 8, one: false });
		expect(short(notes)).toEqual([
			[0, 2, 60],
			[0, 2, 64],
			[0, 2, 67]
		]);
	});

	it('follows the pointer from line to line, also for a note between them', () => {
		expect(dragged(n(1, 1), 0.2, 0.5)).toBe(0);
		expect(dragged(n(1, 1), 0.3, 0.5)).toBe(0.5);
		// sung a little late: it keeps that
		expect(1.1 + dragged(n(1.1, 1), 0.5, 0.5)).toBeCloseTo(1.6);
		expect(dragged(n(1, 1), 0.2, 0)).toBe(0.2);
	});
});

describe('stretching', () => {
	const how = { ...one, grid: 0.5 };
	it('moves one edge to the grid, over what is there', () => {
		expect(short(stretch(line, [1], 'end', 0.6, how).notes)).toEqual([
			[0, 1, 60],
			[1, 1.5, 62],
			[2.5, 1.5, 64],
			[5, 1, 65]
		]);
		expect(short(stretch(line, [2], 'start', -0.5, how).notes).slice(1, 3)).toEqual([
			[1, 0.5, 62],
			[1.5, 2.5, 64]
		]);
	});

	it('never turns a note inside out, nor past the end', () => {
		expect(stretch(line, [0], 'end', -3, how).notes[0].length).toBeGreaterThan(0);
		expect(short(stretch(line, [3], 'end', 9, how).notes).at(-1)).toEqual([5, 3, 65]);
	});

	it('of several doesn’t let one swallow the next', () => {
		const { notes, chosen } = stretch(line, [0, 1], 'end', 1, how);
		expect(notes).toHaveLength(4);
		expect(chosen).toEqual([0, 1]);
		expect(isOneVoice(notes)).toBe(true);
	});
});

describe('splitting and joining', () => {
	it('cuts on the grid nearest the middle, and chooses both halves', () => {
		const cut = split([n(0, 1.5), n(2, 1)], [0], 0.5);
		expect(short(cut.notes)).toEqual([
			[0, 1, 60],
			[1, 0.5, 60],
			[2, 1, 60]
		]);
		expect(cut.chosen).toEqual([0, 1]);
	});

	it('cuts at a beat that is asked for, and not outside the note', () => {
		expect(short(split([n(0, 2)], [0], 0.5, 1.75).notes)).toEqual([
			[0, 1.75, 60],
			[1.75, 0.25, 60]
		]);
		expect(split([n(0, 2)], [0], 0.5, 3).notes).toHaveLength(1);
	});

	it('cuts a note of one cell in its middle', () => {
		expect(split([n(0, 0.5)], [0], 0.5).notes).toHaveLength(2);
	});

	it('joins from the first to the last, or one with the next', () => {
		expect(short(join(line, [0, 2]).notes)).toEqual([
			[0, 4, 64],
			[5, 1, 65]
		]);
		expect(join(line, [2])).toMatchObject({ chosen: [2], notes: { length: 3 } });
		expect(join(line, [3]).notes).toHaveLength(4);
	});
});

describe('adding and deleting', () => {
	it('puts one behind another where there is room for it, and moves nothing away', () => {
		// between beats 4 and 5 is the first gap behind the second note
		const { notes, chosen } = addAfter(line, 1, 62, { ...one, grid: 0.5 });
		expect(short(notes)).toEqual([...short(line).slice(0, 3), [4, 0.5, 62], [5, 1, 65]]);
		expect(chosen).toEqual([3]);
		// a gap that is shorter than the grid's cell is filled
		expect(addAfter([n(0, 1), n(1.25, 1)], 0, 60, { ...one, grid: 1 }).notes[1].length).toBe(0.25);
		expect(short(addAfter([], -1, 67, { ...one, from: 2, grid: 0 }).notes)).toEqual([[2, 0.5, 67]]);
		// no room at all
		const full = [n(0, 4), n(4, 4)];
		expect(addAfter(full, 0, 60, { ...one, grid: 0.5 })).toEqual({ notes: full, chosen: [0] });
	});

	it('puts a note into the cell that was pressed', () => {
		const { notes, chosen } = add(line, { beat: 4.7, pitch: 70 }, { ...one, grid: 0.5 });
		expect(short(notes)[chosen[0]]).toEqual([4.5, 0.5, 70]);
		expect(notes).toHaveLength(5);
	});

	it('chooses what follows what was deleted', () => {
		expect(remove(line, [1])).toMatchObject({ chosen: [1], notes: { length: 3 } });
		expect(remove(line, [3]).chosen).toEqual([2]);
		expect(remove([n(0, 1)], [0])).toEqual({ notes: [], chosen: [] });
	});
});

describe('the key and the grid', () => {
	const off = [n(0, 1, 60), n(1, 1, 61), n(2, 1, 63)];
	it('brings strays to the nearest note, but for the chord’s own', () => {
		expect(toKey(off, [], 'C').notes.map((x) => x.pitch)).not.toContain(61);
		expect(strays(off, 'C')).toBe(2);
		// over Eb its own Eb stays
		expect(strays(off, 'C', [{ chord: 'Eb', beats: 4 }])).toBe(1);
		expect(toKey(off, [1], 'C').notes[2].pitch).toBe(63);
	});

	it('knows what is in a key, a minor one’s leading note too', () => {
		const am = keyOf('Am');
		expect([57, 60, 68, 66].map((p) => inKey(p, am))).toEqual([true, true, true, false]);
	});

	it('pulls starts and ends to the lines', () => {
		const loose = [n(0.1, 0.8), n(1.05, 0.1), n(2, 1)];
		expect(short(toGrid(loose, [], 0.5).notes)).toEqual([
			[0, 1, 60],
			[1, 0.5, 60],
			[2, 1, 60]
		]);
		expect(short(toGrid(loose, [1], 0.5).notes)[0]).toEqual([0.1, 0.8, 60]);
	});
});

describe('the picture', () => {
	it('has room around the notes, and never too few rows', () => {
		expect(rowsFor([n(0, 1, 48), n(1, 1, 72)])).toEqual({ low: 44, high: 76 });
		const { low, high } = rowsFor([n(0, 1, 60)]);
		expect(high - low + 1).toBeGreaterThanOrEqual(19);
		expect(low).toBeLessThan(60);
		expect(rowsFor([n(0, 1, 2)]).low).toBe(0);
		// more than can be handed to Math.min in one call
		const many = Array.from({ length: 200_000 }, (_, i) => n(i, 1, 48 + (i % 25)));
		expect(rowsFor(many)).toEqual({ low: 44, high: 76 });
		const tall = rowsFor([n(0, 1, 60)], 60, 30);
		expect(tall.high - tall.low + 1).toBe(30);
	});

	it('chooses what a box touches', () => {
		expect(notesIn(line, { from: 0.5, to: 2.5, low: 61, high: 70 })).toEqual([1, 2]);
	});

	it('goes from note to note', () => {
		expect(neighbour(line, [], 1)).toBe(0);
		expect(neighbour(line, [1, 2], 1)).toBe(3);
		expect(neighbour(line, [0], -1)).toBe(0);
		expect(neighbour([], [], 1)).toBe(-1);
	});
});
