import { describe, expect, it } from 'vitest';
import { OverlapAdd, planWindows } from './overlap';

describe('planWindows', () => {
	it('puts a short sound in the middle of the one window', () => {
		expect(planWindows(40, 100)).toEqual([-30]);
		expect(planWindows(41, 100)).toEqual([-29]);
		expect(planWindows(100, 100)).toEqual([0]);
		expect(planWindows(0, 100)).toEqual([]);
	});

	it.each([101, 175, 176, 250, 1234, 99999])('covers %i samples with full windows', (n) => {
		const at = planWindows(n, 100);
		expect(at[0]).toBe(0);
		expect(at[at.length - 1]).toBe(n - 100);
		const steps = at.slice(1).map((x, i) => x - at[i]);
		// a quarter shared, and no more windows than that takes (half a sample for rounding)
		expect(Math.max(...steps)).toBeLessThanOrEqual(76);
		expect(steps.length).toBe(Math.ceil((n - 100) / 75));
	});
});

describe('OverlapAdd', () => {
	function run(n: number, segment: number, value: (window: number, i: number) => number) {
		const out = [new Float32Array(n), new Float32Array(n)];
		const filled = [0, 0];
		const largest = { block: 0 };
		const add = new OverlapAdd(2, segment, n, (s, block) => {
			out[s].set(block, filled[s]);
			filled[s] += block.length;
			largest.block = Math.max(largest.block, block.length);
		});
		planWindows(n, segment).forEach((at, w) => {
			add.begin(at);
			const x = Float32Array.from({ length: segment }, (_, i) => value(w, at + i));
			add.add(0, x);
			add.add(
				1,
				x.map((v) => 2 * v)
			);
		});
		add.finish();
		return { out, filled, largest: largest.block };
	}

	it.each([30, 99, 100, 101, 260, 1003])('puts %i samples together again', (n) => {
		const { out, filled, largest } = run(n, 100, (_, i) => i + 1);
		expect(filled).toEqual([n, n]);
		expect(largest).toBeLessThanOrEqual(100);
		for (let i = 0; i < n; i++) {
			expect(Math.abs(out[0][i] - (i + 1)) / (i + 1)).toBeLessThan(1e-5);
			expect(Math.abs(out[1][i] - 2 * (i + 1)) / (i + 1)).toBeLessThan(1e-5);
		}
	});

	it('goes over from one window to the next without a step', () => {
		// windows at 0 and 75 that say 0 and 1
		const { out } = run(175, 100, (w) => w);
		expect(out[0].slice(0, 75).every((x) => x === 0)).toBe(true);
		expect(out[0].slice(100).every((x) => x === 1)).toBe(true);
		const steps = Array.from({ length: 26 }, (_, i) => out[0][75 + i] - out[0][74 + i]);
		expect(Math.min(...steps)).toBeGreaterThan(0);
		expect(Math.max(...steps)).toBeLessThan(0.05);
	});
});
