import { describe, expect, it } from 'vitest';
import { easeOut, Motion, STRIDE, sweep } from './motion';

/** Two shapes, at the left and at the right end, all of whose numbers but x are `value`. */
const pose = (value: number) => {
	const p = new Float32Array(2 * STRIDE).fill(value);
	p[0] = 0;
	p[STRIDE] = 100;
	return p;
};
const left = (m: Motion) => m.now[1];
const right = (m: Motion) => m.now[STRIDE + 1];

describe('easeOut', () => {
	it('is the page’s own curve: quick at first, still at the end', () => {
		expect([easeOut(-1), easeOut(0), easeOut(1), easeOut(2)]).toEqual([0, 0, 1, 1]);
		// read off cubic-bezier(0.22, 1, 0.36, 1)
		expect(easeOut(0.25)).toBeCloseTo(0.77, 1);
		expect(easeOut(0.5)).toBeGreaterThan(0.94);
	});
});

describe('Motion', () => {
	it('goes through every move and ends exactly in the last pose', () => {
		const m = new Motion(pose(0));
		m.go(
			[
				{ to: pose(10), at: 100, when: sweep(100, 0, 100) },
				{ to: pose(-4), at: 300, when: sweep(100, 50, 100) }
			],
			1000
		);
		expect(m.step(1050)).toBe(true);
		expect(left(m)).toBe(0);
		m.step(1250);
		expect(left(m)).toBe(10);
		// nothing moves here, but it isn't over
		expect(m.step(1290)).toBe(true);
		m.step(1310);
		expect(m.step(1451)).toBe(false);
		expect(m.now).toEqual(pose(-4));
	});

	it('sets off from left to right', () => {
		const m = new Motion(pose(0));
		m.go([{ to: pose(10), at: 0, when: sweep(100, 80, 100) }], 0);
		m.step(60);
		expect(left(m)).toBeGreaterThan(5);
		expect(right(m)).toBe(0);
	});

	it('goes on from where things are when a step is left halfway', () => {
		const m = new Motion(pose(0));
		m.go([{ to: pose(10), at: 0, when: sweep(100, 0, 100) }], 0);
		m.step(20);
		const there = left(m);
		expect(there).toBeGreaterThan(1);
		expect(there).toBeLessThan(10);
		m.go([{ to: pose(-10), at: 0, when: sweep(100, 0, 100) }], 20);
		m.step(20);
		expect(left(m)).toBe(there);
	});

	it('has its own time for every shape, and goes from one move to the next without a jump', () => {
		// the right one sets off again while the left one is still on its way, and the left one never does
		const moves = [
			{ to: pose(10), at: 0, when: sweep(200) },
			{ to: pose(20), at: 100, when: (s: number) => (s ? ([0, 100] as const) : null) }
		];
		const slow = new Motion(pose(0));
		slow.go(moves, 0);
		slow.step(100);
		const there = right(slow);
		expect(there).toBeLessThan(10);
		expect(left(slow)).toBe(there);
		slow.step(150);
		expect(right(slow)).toBeGreaterThan(there);
		expect(right(slow)).toBeGreaterThan(left(slow));
		slow.step(200);
		expect([left(slow), right(slow)]).toEqual([10, 20]);

		// however few frames there are, it comes by the same way
		const fast = new Motion(pose(0));
		fast.go(moves, 0);
		for (let time = 0; time <= 150; time += 10) fast.step(time);
		const rare = new Motion(pose(0));
		rare.go(moves, 0);
		rare.step(150);
		expect(right(rare)).toBeCloseTo(right(fast), 4);
	});

	it('goes at one speed where it is asked to, as a playhead does', () => {
		const m = new Motion(pose(0));
		m.go([{ to: pose(10), at: 0, when: sweep(100), even: true }], 0);
		m.step(30);
		expect(left(m)).toBeCloseTo(3, 5);
		m.step(80);
		expect(left(m)).toBeCloseTo(8, 5);
	});

	it('stands at once where nothing may move', () => {
		const m = new Motion(pose(0));
		m.go([{ to: pose(10), at: 0, when: sweep(100, 0, 100) }], 0);
		m.stand(pose(7));
		expect(m.step(50)).toBe(false);
		expect(m.now).toEqual(pose(7));
	});
});
