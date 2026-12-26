import { describe, expect, it } from 'vitest';
import { angleOf, arcPath, fullArc, onStep, valueAfterKey, type Range } from './turn';

const PAN: Range = { min: -1, max: 1, step: 0.01 };

describe('a knob', () => {
	it('points straight up in the middle and 135 degrees to either side at the ends', () => {
		expect([-1, -0.5, 0, 1, 5].map((v) => angleOf(v, PAN))).toEqual([-135, -67.5, 0, 135, 135]);
	});

	it('keeps to its steps, without the dust of floating point', () => {
		expect(onStep(0.30000000000000004, PAN)).toBe(0.3);
		expect(onStep(-0.004, PAN)).toBe(0);
		expect(Object.is(onStep(-0.004, PAN), 0)).toBe(true);
		expect(onStep(3, PAN)).toBe(1);
		expect(onStep(7, { min: 0, max: 100, step: 5 })).toBe(5);
	});

	it('lights the arc between rest and value, whichever comes first', () => {
		expect(arcPath(0, 90, 10)).toBe('M0.00 -10.00A10 10 0 0 1 10.00 -0.00');
		expect(arcPath(90, 0, 10)).toBe(arcPath(0, 90, 10));
		expect(arcPath(20, 20, 10)).toBe('');
		// more than half way round takes the long way
		expect(fullArc(10)).toContain(' 0 1 1 ');
	});

	it('moves by keys, fine with Shift, and goes back to rest', () => {
		expect(valueAfterKey(0, 'ArrowRight', false, 0, PAN)).toBe(0.1);
		expect(valueAfterKey(0, 'ArrowLeft', true, 0, PAN)).toBe(-0.01);
		expect(valueAfterKey(0.8, 'PageUp', false, 0, PAN)).toBe(1);
		expect(valueAfterKey(0.8, 'Home', false, 0, PAN)).toBe(-1);
		expect(valueAfterKey(0.8, 'Backspace', false, 0, PAN)).toBe(0);
		expect(valueAfterKey(0.8, 'Tab', false, 0, PAN)).toBeNull();
	});
});
