import { describe, expect, it } from 'vitest';
import { GAIN_RANGE, LEVEL_RANGE } from '../../state/edits';
import { barHeight, barLevel, offsetAfterKey, readDb, reliefOf } from './db';

describe('a level that is typed', () => {
	it.each([
		['-6', -6],
		['−6.5', -6.5],
		['-6,55', -6.5],
		['+ 2 dB', 2],
		['3', 3],
		['.5', 0.5],
		['-3 дБ', -3],
		['99', 6],
		['-99', -60],
		['-0', 0]
	])('reads %s', (text, db) => expect(readDb(text, LEVEL_RANGE)).toBe(db));

	it('reads silence where a fader has it, and not for a section’s own level', () => {
		for (const text of ['−∞', '-inf', 'off', '∞'])
			expect([readDb(text, LEVEL_RANGE), readDb(text, GAIN_RANGE)]).toEqual([-60, null]);
	});

	it.each(['', '-', 'loud', '1.2.3', '6 bars', '--6'])('is none: "%s"', (text) =>
		expect(readDb(text, LEVEL_RANGE)).toBeNull()
	);
});

describe('the keys of a section’s own level', () => {
	it('go half a decibel, a tenth with Shift, and stay within the range', () => {
		expect(offsetAfterKey(-6.8, 'ArrowUp', false, 0)).toBe(-6.3);
		expect(offsetAfterKey(0.1, 'ArrowDown', true, 0)).toBe(0);
		expect(offsetAfterKey(11.8, 'PageUp', false, 0)).toBe(12);
		expect(offsetAfterKey(0, 'Home', false, 0)).toBe(-24);
	});
	it('lead back to where it rests, and leave other keys alone', () => {
		expect(offsetAfterKey(3, 'Delete', false, -6.8)).toBe(-6.8);
		expect(offsetAfterKey(3, 'a', false, 0)).toBeNull();
	});
});

describe('relief for the limiter', () => {
	it('is offered once it is heard, and leaves it a decibel at most', () => {
		expect([0, 2.9].map(reliefOf)).toEqual([null, null]);
		for (const most of [3, 3.4, 7.9]) {
			const left = most - reliefOf(most)!;
			expect(left).toBeGreaterThan(0);
			expect(left).toBeLessThanOrEqual(1);
		}
	});
});

describe('a bar', () => {
	it('grows with the level and leads back to it', () => {
		const levels = [-60, -50, -42, -37, -20, -14, -9, -6];
		const heights = levels.map(barHeight);
		expect(heights).toEqual([...heights].sort((a, b) => a - b));
		heights.forEach((h, i) => expect(barLevel(h)).toBeCloseTo(levels[i], 9));
	});
	it('is never nothing and never higher than its place', () => {
		expect([barHeight(-90), barHeight(20)]).toEqual([0.03, 1]);
		expect([barLevel(0), barLevel(2)]).toEqual([-60, -6]);
	});
});
