import { describe, expect, it } from 'vitest';
import {
	beatAtX,
	blockAt,
	dropIndex,
	dropX,
	GAP,
	LEAST,
	planStrip,
	shareOf,
	xOfBeat
} from './strip';

const starts = (...beats: number[]) =>
	beats.reduce((all, b) => [...all, all[all.length - 1] + b], [0]);

describe('planStrip', () => {
	it('shares the width out by length, with the gaps between', () => {
		const { blocks, width } = planStrip(starts(16, 32, 32), 800 + 2 * GAP);
		expect(blocks.map((b) => Math.round(b.width))).toEqual([160, 320, 320]);
		expect(blocks.map((b) => Math.round(b.left))).toEqual([0, 160 + GAP, 480 + 2 * GAP]);
		expect(width).toBeCloseTo(800 + 2 * GAP);
	});

	it('keeps short ones wide enough, at the cost of the others', () => {
		const { blocks, width } = planStrip(starts(1, 200, 4), 600);
		expect(blocks[0].width).toBe(LEAST);
		expect(blocks[2].width).toBe(LEAST);
		expect(width).toBeCloseTo(600);
	});

	it('goes on past the width when even the least is too much', () => {
		const { blocks, width } = planStrip(starts(...Array.from({ length: 40 }, () => 4)), 600);
		expect(blocks.every((b) => b.width >= LEAST - 1e-6)).toBe(true);
		expect(width).toBeCloseTo(40 * LEAST + 39 * GAP);
	});

	it('has nothing for no sections', () => {
		expect(planStrip([0], 600)).toEqual({ blocks: [], width: 600 });
		expect(xOfBeat(planStrip([0], 600), 4)).toBe(0);
		expect(blockAt(planStrip([0], 600), 4)).toBe(-1);
	});
});

describe('places', () => {
	const plan = planStrip(starts(1, 200, 4), 600);

	it('finds the beat drawn at a place, and back, also where sections are not to scale', () => {
		for (const beat of [0, 0.5, 1, 77, 200.9, 203, 205])
			expect(beatAtX(plan, xOfBeat(plan, beat))).toBeCloseTo(beat);
	});

	it('stays inside the song', () => {
		expect(beatAtX(plan, -50)).toBe(0);
		expect(beatAtX(plan, 5000)).toBe(205);
		expect(xOfBeat(plan, 900)).toBeCloseTo(600);
	});

	it('tells the section under the pointer', () => {
		expect([0, LEAST + GAP + 1, 599].map((x) => blockAt(plan, x))).toEqual([0, 1, 2]);
		expect([-9, 9000].map((x) => blockAt(plan, x))).toEqual([0, 2]);
	});
});

describe('moving a section', () => {
	const plan = planStrip(starts(4, 4, 4, 4), 4 * 100 + 3 * GAP);

	it('goes where its middle is among the others', () => {
		expect(dropIndex(plan, 0, 40)).toBe(0);
		expect(dropIndex(plan, 0, 170)).toBe(1);
		expect(dropIndex(plan, 0, 900)).toBe(3);
		expect(dropIndex(plan, 3, 20)).toBe(0);
		expect(dropIndex(plan, 2, 250)).toBe(2);
	});

	it('shows the line where it will stand', () => {
		expect(dropX(plan, 0, 1)).toBe(plan.blocks[2].left - GAP / 2);
		expect(dropX(plan, 3, 0)).toBe(-GAP / 2);
		expect(dropX(plan, 0, 3)).toBeCloseTo(plan.width);
		expect(dropX(planStrip(starts(4), 100), 0, 0)).toBe(0);
	});
});

it('lights the sections of a job one after the other', () => {
	const blocks = [
		{ from: 0, to: 10 },
		{ from: 10, to: 40 }
	];
	expect(shareOf(blocks, 0)).toEqual([0, 0]);
	expect(shareOf(blocks, 0.125)).toEqual([0.5, 0]);
	expect(shareOf(blocks, 0.625)).toEqual([1, 0.5]);
	expect(shareOf(blocks, 1)).toEqual([1, 1]);
});
