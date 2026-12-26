import { describe, expect, it } from 'vitest';
import { COLUMNS, loudness, partOf, PARTS, STARTS, STEMS, together, type Stem } from './outline';

const mean = (of: (column: number) => number, part: number) => {
	let sum = 0;
	for (let c = STARTS[part]; c < STARTS[part + 1]; c++) sum += of(c);
	return sum / PARTS[part].columns;
};
const [INTRO, VERSE, CHORUS, , , OUTRO] = PARTS.keys();

describe('the song of the pictures', () => {
	it('knows the section of every column', () => {
		expect([0, STARTS[1] - 1, STARTS[1], COLUMNS - 1].map(partOf)).toEqual([0, 0, 1, 5]);
	});

	it('is played like one: no voice before the verse or after the last chorus, and more in a chorus', () => {
		const of = (stem: Stem) => (c: number) => loudness(stem, c);
		expect([mean(of('vocals'), INTRO), mean(of('vocals'), OUTRO)]).toEqual([0, 0]);
		for (const stem of STEMS)
			expect([stem, mean(of(stem), CHORUS) > mean(of(stem), VERSE)]).toEqual([stem, true]);
		expect(mean(together, CHORUS)).toBeGreaterThan(1.3 * mean(together, VERSE));
	});

	it('stays within what can be drawn, and another take is another one', () => {
		let apart = 0;
		for (let c = 0; c < COLUMNS; c++) {
			const all = [together(c), ...STEMS.flatMap((s) => [loudness(s, c), loudness(s, c, 31)])];
			for (const x of all) expect(x >= 0 && x <= 1).toBe(true);
			apart += Math.abs(loudness('bass', c) - loudness('bass', c, 31));
		}
		expect(apart / COLUMNS).toBeGreaterThan(0.05);
	});
});
