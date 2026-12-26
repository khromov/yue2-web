import { describe, expect, it } from 'vitest';
import { applyCurve, CEILING, limit, Limiter, LOOK_AHEAD } from './limiter';
import { maxDifference, noise, tone } from './test-project';

const copy = (x: Float32Array[]) => x.map((ch) => ch.slice());
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('limit', () => {
	it('does not touch a bit of what is below the ceiling', () => {
		const x = noise(1, 3, 2);
		x[0][20_000] = CEILING - 1e-6;
		const y = copy(x);
		const { report, curve } = limit(y);
		expect(y).toEqual(x);
		expect(report).toMatchObject({ reduction: 0, seconds: 0 });
		expect(curve).toBeNull();
	});

	it('keeps every sample under the ceiling and says by how much', () => {
		const x = [...tone(2, 90, 0.4), ...tone(2, 91, 0.4)];
		for (let i = 40_000; i < 50_000; i++) x[0][i] *= 5;
		x[1][70_000] = -1.9;
		const y = copy(x);
		const { report } = limit(y);
		expect(Math.max(peak(y[0]), peak(y[1]))).toBeLessThanOrEqual(CEILING * (1 + 1e-6));
		expect(report.peak).toBeCloseTo(2, 2);
		expect(report.reduction).toBeCloseTo(20 * Math.log10(2 / CEILING), 1);
		expect(report.seconds).toBeGreaterThan(0.2);
		expect(report.seconds).toBeLessThan(1.7);
		// before it had to act, and long after, the samples are the ones that came in
		const until = 40_000 - LOOK_AHEAD;
		expect(maxDifference(x[0], y[0], 0, until)).toBe(0);
		// and both sides are turned down alike: the picture stays where it is
		const at = 45_000;
		expect(y[1][at] / x[1][at]).toBeCloseTo(y[0][at] / x[0][at], 5);
	});

	it('gives the parts what it gave the mix, so that they add up', () => {
		const parts = [noise(1, 5, 2), tone(1, 70, 1.2).concat(tone(1, 70, 1.1)), noise(1, 6, 2)];
		const mix = parts[0].map((_, c) =>
			parts[0][c].map((v, i) => v + parts[1][c][i] + parts[2][c][i])
		);
		const { curve } = limit(mix);
		for (const p of parts) applyCurve(p, curve);
		for (const c of [0, 1]) {
			const sum = parts[0][c].map((v, i) => v + parts[1][c][i] + parts[2][c][i]);
			expect(maxDifference(sum, mix[c])).toBeLessThan(1e-6);
		}
	});

	it('counts what it did to the sound, not to the silence around it', () => {
		// at work for its 5 ms before a peak and long after, where there is only so much sound
		for (const at of [10, 2000]) {
			const x = [new Float32Array(2400)];
			x[0][at] = 2;
			const { report, curve } = limit(x);
			const { from, gains } = curve!.parts[0];
			expect([from, gains.length]).toEqual([0, 2400]);
			const worked = gains.filter((g) => g < 1).length;
			expect(worked).toBeGreaterThan(400);
			expect(report.seconds).toBeCloseTo(worked / 48000, 9);
		}
	});

	it('takes a sample that is no number for silence', () => {
		const x = [new Float32Array(2000).fill(0.5)];
		x[0][500] = NaN;
		x[0][600] = Infinity;
		limit(x);
		expect([x[0][499], x[0][500], x[0][600], x[0][601]]).toEqual([0.5, 0, 0, 0.5]);
	});
});

describe('Limiter', () => {
	it('gives the same live, in small blocks, as over the whole', () => {
		const x = noise(1, 9, 2).map((ch) => ch.map((v) => v * 8));
		const whole = copy(x);
		limit(whole);
		const live = new Limiter(2);
		const out = x.map((ch) => new Float32Array(ch.length));
		for (let at = 0; at < x[0].length; at += 128) {
			const block = x.map((ch) => ch.slice(at, at + 128));
			live.process(block);
			block.forEach((b, c) => out[c].set(b, at));
		}
		expect(maxDifference(whole[0], out[0], 0, 47_000, LOOK_AHEAD)).toBe(0);
	});
});
