import { describe, expect, it } from 'vitest';
import {
	StreamResampler,
	filterFromNet,
	filterToNet,
	resampleInto,
	resampledLength,
	type ResampleFilter,
	type Stretch
} from './resample';

function sound(n: number, f: (i: number) => number): Stretch {
	const left = Float32Array.from({ length: n }, (_, i) => f(i));
	return { start: 0, left, right: left.map((x) => -x / 2) };
}

const tone = (hz: number, rate: number) => (i: number) => Math.sin((2 * Math.PI * hz * i) / rate);

function resample(f: ResampleFilter, input: Stretch): Stretch {
	const out = sound(resampledLength(f, input.left.length), () => 0);
	resampleInto(f, input, out);
	return out;
}

/** The furthest two sounds are apart, away from the ends, where a tone sets in at once. */
function apart(a: Float32Array, b: Float32Array, edge = 200): number {
	let off = 0;
	for (let i = edge; i < a.length - edge; i++) off = Math.max(off, Math.abs(a[i] - b[i]));
	return off;
}

const db = (x: number) => 20 * Math.log10(x);

describe('resampling', () => {
	it.each([40, 1000, 10000, 19500])('keeps a tone of %i Hz as it was, and in time', (hz) => {
		const down = resample(filterToNet(), sound(9600, tone(hz, 48000)));
		expect(down.left).toHaveLength(8820);
		expect(db(apart(down.left, sound(8820, tone(hz, 44100)).left))).toBeLessThan(-75);
		expect(down.right[4000]).toBeCloseTo(-down.left[4000] / 2, 6);
		const up = resample(filterFromNet(), sound(8820, tone(hz, 44100)));
		expect(up.left).toHaveLength(9600);
		expect(db(apart(up.left, sound(9600, tone(hz, 48000)).left))).toBeLessThan(-75);
	});

	it('lets nothing above the lower rate fold back', () => {
		const down = resample(filterToNet(), sound(9600, tone(22500, 48000)));
		expect(db(apart(down.left, new Float32Array(8820)))).toBeLessThan(-80);
	});

	it('leaves a click where it was', () => {
		const click = sound(4800, (i) => (i === 2400 ? 1 : 0));
		const back = resample(filterFromNet(), resample(filterToNet(), click));
		expect(back.left).toHaveLength(4800);
		expect(back.left.indexOf(Math.max(...back.left))).toBe(2400);
		// and it is even around there: no part of a sample late
		expect(back.left[2399]).toBeCloseTo(back.left[2401], 4);
	});

	it('gives any stretch of the result on its own', () => {
		const input = sound(3000, tone(3000, 48000));
		const all = resample(filterToNet(), input);
		const part = { ...sound(700, () => 1), start: -200 };
		resampleInto(filterToNet(), input, part);
		// silence before the sound, as far as the filter does not reach into it
		expect(part.left.subarray(0, 130).every((x) => x === 0)).toBe(true);
		expect(part.left.subarray(200)).toEqual(all.left.subarray(0, 500));
	});

	it.each([[[1500, 1, 0, 40, 1459]], [[10, 10, 2980]], [[3000]]])(
		'is the same in pieces of %j',
		(pieces) => {
			const input = sound(3000, (i) => Math.sin(i * i * 1e-3));
			const n = resampledLength(filterFromNet(), 3000);
			const out = sound(n, () => 0);
			const stream = new StreamResampler(filterFromNet(), out);
			let at = 0;
			for (const p of pieces) {
				stream.push(input.left.subarray(at, at + p), input.right.subarray(at, at + p));
				at += p;
			}
			stream.finish();
			expect(at).toBe(3000);
			const whole = resample(filterFromNet(), input);
			expect(out.left).toEqual(whole.left);
			expect(out.right).toEqual(whole.right);
		}
	);
});
