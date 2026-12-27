import { describe, expect, it } from 'vitest';
import type { ChordSpan, Meter } from '../../model';
import {
	barsOf,
	beatOf,
	cleared,
	edgeNear,
	halved,
	linesOf,
	moved,
	nextOpen,
	placeAt,
	placesOf,
	sameChords,
	stretched
} from './row';

const FOUR: Meter = { beats: 4, unit: 4 };
const SIX: Meter = { beats: 6, unit: 8 };

/** "Am 4, F 2, - 2" */
const row = (text: string): ChordSpan[] =>
	text.split(', ').map((s) => {
		const [chord, beats] = s.split(' ');
		return { chord: chord === '-' ? '' : chord, beats: Number(beats) };
	});
const text = (spans: readonly ChordSpan[]) =>
	spans.map((s) => `${s.chord || '-'} ${s.beats}`).join(', ');

describe('placesOf', () => {
	it('gives every bar without a chord a place of its own', () => {
		expect(text(placesOf(row('- 16'), 4, FOUR))).toBe('- 4, - 4, - 4, - 4');
		expect(text(placesOf(row('Am 6, - 10'), 4, FOUR))).toBe('Am 6, - 2, - 4, - 4');
	});

	it('is as long as the section, whatever is stored', () => {
		expect(text(placesOf(row('Am 4'), 3, FOUR))).toBe('Am 4, - 4, - 4');
		expect(text(placesOf(row('Am 4, F 8'), 2, FOUR))).toBe('Am 4, F 4');
		expect(text(placesOf([], 1, FOUR))).toBe('- 4');
	});

	it('parts an empty bar where the chosen place lies, and no chord', () => {
		const half = { beat: 6, beats: 2 };
		expect(text(placesOf(row('Am 4, - 8'), 3, FOUR, half))).toBe('Am 4, - 2, - 2, - 4');
		expect(text(placesOf(row('Am 12'), 3, FOUR, half))).toBe('Am 12');
	});

	it('keeps two halves with one chord apart', () => {
		expect(text(placesOf(row('Am 2, Am 2'), 1, FOUR))).toBe('Am 2, Am 2');
	});
});

describe('linesOf', () => {
	const places = placesOf(row('Am 4, F 4, C 4, G 8, Am 4'), 6, FOUR);

	it('cuts a chord that goes over the end of a line and says so', () => {
		const lines = linesOf(places, 6, FOUR, 4);
		expect(lines.map((l) => [l.bar, l.bars])).toEqual([
			[0, 4],
			[4, 2]
		]);
		expect(lines[0].cells.at(-1)).toMatchObject({
			chord: 'G',
			index: 3,
			from: 12,
			to: 16,
			begins: true,
			ends: false
		});
		expect(lines[1].cells[0]).toMatchObject({
			chord: 'G',
			index: 3,
			from: 0,
			to: 4,
			begins: false,
			ends: true
		});
	});

	it('names bars and beats from 1', () => {
		expect(places.map((p) => barsOf(p, FOUR))).toEqual([
			[1, 1],
			[2, 2],
			[3, 3],
			[4, 5],
			[6, 6]
		]);
		const [, half] = placesOf(row('Am 2, F 2'), 1, FOUR);
		expect([barsOf(half, FOUR), beatOf(half, FOUR)]).toEqual([[1, 1], 3]);
		const [, six] = placesOf(row('Am 1.5, F 1.5'), 1, SIX);
		expect(beatOf(six, SIX)).toBe(4);
		// off the beat it is the beat it comes after, as the clock counts
		const [, late] = placesOf(row('Am 3.5, F 0.5'), 1, FOUR);
		expect(beatOf(late, FOUR)).toBe(4);
		const [, third, off] = placesOf(row(`Am ${4 / 3}, F ${2 / 3}, C 0.5, G 1.5`), 1, FOUR);
		expect([beatOf(third, FOUR), beatOf({ ...off, start: 2.75 }, SIX)]).toEqual([2, 6]);
	});
});

describe('stretched', () => {
	const places = placesOf(row('Am 4, F 4, C 4'), 3, FOUR);

	it('covers what follows when it gets longer', () => {
		expect(text(stretched(places, 0, 6, FOUR))).toBe('Am 6, F 2, C 4');
		expect(text(stretched(places, 0, 8, FOUR))).toBe('Am 8, C 4');
		expect(text(stretched(places, 0, 99, FOUR))).toBe('Am 12');
	});

	it('gives the room it leaves to what follows', () => {
		expect(text(stretched(places, 0, 2.3, FOUR))).toBe('Am 2, F 6, C 4');
		expect(text(stretched(places, 1, 5, FOUR))).toBe('Am 4, F 1, C 7');
	});

	it('leaves a beat at least, and the end of the section where it is', () => {
		expect(text(stretched(places, 0, -5, FOUR))).toBe('Am 1, F 7, C 4');
		expect(text(stretched(places, 2, 9, FOUR))).toBe('Am 4, F 4, C 4');
	});
});

describe('moved', () => {
	const places = placesOf(row('Am 4, F 2, C 2, G 4'), 3, FOUR);

	it('puts it before another and closes up', () => {
		expect(text(moved(places, 0, 3))).toBe('F 2, C 2, Am 4, G 4');
		expect(text(moved(places, 3, 0))).toBe('G 4, Am 4, F 2, C 2');
		expect(text(moved(places, 1, 2))).toBe(text(places));
	});

	it('goes to the nearest edge', () => {
		expect([0, 1.9, 2.1, 4.9, 5.1, 40, -3].map((b) => edgeNear(places, b))).toEqual([
			0, 0, 1, 1, 2, 4, 0
		]);
	});
});

describe('halved', () => {
	it('parts a bar in two and chooses the second half', () => {
		expect(halved(placesOf(row('Am 4, F 4'), 2, FOUR), 0, FOUR)).toEqual({
			chords: row('Am 2, Am 2, F 4'),
			beat: 2,
			beats: 2
		});
	});

	it('keeps to the beats', () => {
		const three = halved(placesOf(row('Am 3'), 1, { beats: 3, unit: 4 }), 0, { beats: 3, unit: 4 });
		expect(text(three!.chords)).toBe('Am 2, Am 1');
		expect(text(halved(placesOf(row('Am 3'), 1, SIX), 0, SIX)!.chords)).toBe('Am 1.5, Am 1.5');
		expect(halved(placesOf(row('Am 1, F 3'), 1, FOUR), 0, FOUR)).toBeNull();
	});
});

describe('cleared', () => {
	it('empties a bar, and gives a part of one to the chord before it', () => {
		const places = placesOf(row('Am 4, F 2, C 2, G 4'), 3, FOUR);
		expect(text(cleared(places, 0, FOUR).chords)).toBe('- 4, F 2, C 2, G 4');
		const { chords, index } = cleared(places, 2, FOUR);
		expect([text(chords), index]).toEqual(['Am 4, F 4, G 4', 1]);
	});
});

it('finds places', () => {
	const places = placesOf(row('Am 4, - 4, F 4, - 4'), 4, FOUR);
	expect([placeAt(places, 0), placeAt(places, 4), placeAt(places, 99)]).toEqual([0, 1, 3]);
	expect([nextOpen(places, 0)?.start, nextOpen(places, 1)?.start]).toEqual([4, 12]);
	expect(nextOpen(places, 3)).toBeNull();
});

it('compares rows by how they sound', () => {
	expect(sameChords(row('C 4, C 4'), row('C 8'))).toBe(true);
	expect(sameChords(row('C 4, F 4'), row('C 8'))).toBe(false);
});
