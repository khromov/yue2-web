import { describe, expect, it } from 'vitest';
import { besideOthers, measureSound } from './measure';

const sine = (seconds: number, db: number, hz = 997) => {
	const level = 10 ** (db / 20);
	return Float32Array.from(
		{ length: seconds * 48000 },
		(_, i) => level * Math.sin((2 * Math.PI * hz * i) / 48000)
	);
};

describe('measureSound', () => {
	it('measures loudness as BS.1770 defines it', () => {
		// its own example: a sine of 997 Hz at full scale on one side is -3.01 LUFS, on both 0
		const one = [sine(3, 0), new Float32Array(3 * 48000)];
		expect(measureSound(one).loudness).toBeCloseTo(-3.01, 1);
		expect(measureSound([sine(3, -20), sine(3, -20)]).loudness).toBeCloseTo(-20, 1);
		expect(measureSound([sine(3, -20)]).loudness).toBeCloseTo(-23.01, 1);
	});

	it('finds the loudest sample on either side and the length, and knows silence', () => {
		const right = new Float32Array(48000);
		right[30000] = -0.75;
		const facts = measureSound([new Float32Array(48000), right]);
		expect([facts.peak, facts.seconds, facts.peaks.frames]).toEqual([0.75, 1, 48000]);
		expect(Math.min(...facts.peaks.levels[0])).toBe(-0.75);
		const silent = measureSound([new Float32Array(48000), new Float32Array(48000)]);
		expect([silent.peak, silent.loudness]).toEqual([0, null]);
	});
});

it('says how loud a song is beside others, a small difference is none', () => {
	expect([-9, -12.5, -14, -16, -17.7, -21, -25].map(besideOthers)).toEqual([
		'louder',
		'alike',
		'alike',
		'alike',
		'quieter',
		'quieter',
		'muchQuieter'
	]);
});
