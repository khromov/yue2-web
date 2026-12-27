import { describe, expect, it } from 'vitest';
import { barText, timeText } from './clock';

describe('the clocks', () => {
	it('show minutes, seconds and tenths, never a moment that hasn’t come', () => {
		expect([0, 9.99, 42.3, 59.999, 60, 754.06].map((s) => timeText(s))).toEqual([
			'0:00.0',
			'0:09.9',
			'0:42.3',
			'0:59.9',
			'1:00.0',
			'12:34.0'
		]);
		expect(timeText(3723.4)).toBe('1:02:03.4');
		expect(timeText(-1)).toBe('0:00.0');
		expect(timeText(NaN)).toBe('0:00.0');
		expect(timeText(59.6, false)).toBe('0:59');
	});

	it('is not a tenth behind for a time that floating point can’t hold', () => {
		// 0.7 * 3 = 2.0999999999999996
		expect(timeText(0.7 * 3)).toBe('0:02.1');
	});

	it('count bars and beats from 1, in the beats of the meter', () => {
		const four = { beats: 4, unit: 4 } as const;
		expect([0, 3.9, 4, 47.5].map((b) => barText(b, four))).toEqual(['1.1', '1.4', '2.1', '12.4']);
		// 6/8: a bar is three quarter notes, six beats
		const six = { beats: 6, unit: 8 } as const;
		expect([0, 0.5, 2.9, 3].map((b) => barText(b, six))).toEqual(['1.1', '1.2', '1.6', '2.1']);
	});
});
