import { describe, expect, it } from 'vitest';
import { ONSET_RATE, onsetCurve, onsetEvents } from './onset';
import { resample } from './resample';
import { hit, noise, pluck, RATE, silence, sing } from './test-sounds';

const events = (x: Float32Array) => onsetEvents(onsetCurve(resample(x, RATE, ONSET_RATE)));

describe('onsetEvents', () => {
	for (const [name, play] of [
		['hats', (x: Float32Array, t: number) => hit(x, t, 0, 0.3, noise(1))],
		['kicks', (x: Float32Array, t: number) => hit(x, t, 1, 0.5, noise(1))],
		['plucks', (x: Float32Array, t: number) => pluck(x, t, 57, 0.4, 0.3)]
	] as const) {
		it(`hears ${name} within 7 ms of where they are`, () => {
			const x = silence(5.2);
			const times = Array.from({ length: 9 }, (_, i) => 0.3 + i * 0.5137);
			for (const t of times) play(x, t);
			const heard = events(x).filter((e) => e.weight > 0.5);
			expect(heard).toHaveLength(times.length);
			heard.forEach((e, i) => expect(Math.abs(e.time - times[i])).toBeLessThan(0.007));
		});
	}

	it('hears no attack in a held note with vibrato', () => {
		const x = sing([{ start: 0.5, end: 3.5, pitch: 62, vibrato: 0.8 }], 4);
		const heard = events(x).filter((e) => e.weight > 0.3);
		expect(heard).toHaveLength(1);
		expect(heard[0].time).toBeCloseTo(0.5, 1);
	});

	it('hears nothing in silence', () => {
		expect(events(silence(2))).toEqual([]);
	});
});
