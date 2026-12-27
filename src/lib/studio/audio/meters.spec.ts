import { describe, expect, it } from 'vitest';
import { levelOf, MeterFall, meterPosition } from './meters';

describe('levelOf', () => {
	it('gives the peak of the louder side and the loudness of both', () => {
		const sine = Float32Array.from({ length: 4800 }, (_, i) => 0.5 * Math.sin(i * 0.1));
		const l = levelOf([sine, new Float32Array(4800)]);
		expect(l.peak).toBeCloseTo(0.5, 3);
		expect(l.rms).toBeCloseTo(0.25, 2); // -3 dB for the sine, -3 for the silent side
		expect(levelOf([Float32Array.of(-0.9, 0.2)]).peak).toBeCloseTo(0.9, 6);
		expect(levelOf([])).toEqual({ peak: 0, rms: 0 });
	});
});

describe('MeterFall', () => {
	it('rises at once, falls at its pace and holds the peak', () => {
		const m = new MeterFall(20, 1);
		m.update({ peak: 1, rms: 0.5 }, 10);
		expect([m.peak, m.rms, m.hold]).toEqual([1, 0.5, 1]);
		m.update({ peak: 0, rms: 0 }, 10.5);
		expect(m.peak).toBeCloseTo(10 ** (-10 / 20), 6);
		expect(m.hold).toBe(1);
		m.update({ peak: 0, rms: 0 }, 11.5);
		expect(m.hold).toBeLessThan(1);
		expect(m.max).toBe(1);
		m.clear();
		m.update({ peak: 0.2, rms: 0.1 }, 12);
		expect(m.max).toBe(0.2);
	});
});

it('places a level on the scale', () => {
	expect(meterPosition(1)).toBe(1);
	expect(meterPosition(10 ** (-30 / 20))).toBeCloseTo(0.5, 9);
	expect([meterPosition(0), meterPosition(4)]).toEqual([0, 1]);
	expect(meterPosition(1, -60, 6)).toBeCloseTo(60 / 66, 9);
});
