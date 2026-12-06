import { describe, expect, it } from 'vitest';
import { barsFrom, computePeaks, silhouette } from './peaks';

describe('computePeaks', () => {
	it('keeps the loudest sample of any channel per slice', () => {
		const l = new Float32Array([0.1, -0.5, 0.2, 0.0, 0.3, -0.1, 0.0, 0.05]);
		const r = new Float32Array([0.0, 0.2, -0.9, 0.1, 0.0, 0.0, 0.4, 0.0]);
		expect(Array.from(computePeaks([l, r], 4))).toEqual([
			0.5,
			expect.closeTo(0.9, 6),
			expect.closeTo(0.3, 6),
			expect.closeTo(0.4, 6)
		]);
	});

	it('copes with more slices than samples and with silence', () => {
		expect(computePeaks([new Float32Array([0.5])], 3).length).toBe(3);
		expect(Array.from(computePeaks([], 2))).toEqual([0, 0]);
	});
});

describe('barsFrom', () => {
	it('shrinks peaks to the bar count with the loudest bar at 1', () => {
		const bars = barsFrom(new Float32Array([0.1, 0.2, 0.4, 0.8]), 2);
		expect(bars).toHaveLength(2);
		expect(bars[1]).toBe(1);
		expect(bars[0]).toBeCloseTo(Math.pow(0.25, 0.8), 6);
	});

	it('returns flat zeros for silence', () => {
		expect(barsFrom(new Float32Array(8), 4)).toEqual([0, 0, 0, 0]);
	});
});

describe('silhouette', () => {
	it('is deterministic and bounded', () => {
		const a = silhouette(48, 3);
		expect(a).toEqual(silhouette(48, 3));
		expect(a).not.toEqual(silhouette(48, 4));
		expect(Math.min(...a)).toBeGreaterThanOrEqual(0.12);
		expect(Math.max(...a)).toBeLessThanOrEqual(1);
	});
});
