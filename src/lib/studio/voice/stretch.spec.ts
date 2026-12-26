import { describe, expect, it } from 'vitest';
import { hertz, loudnessOf, marksOf, stretchVoice, type Knot } from './stretch';

const RATE = 24000;
const HOP = 0.01;

/** A voice of a kind: pulses through a filter, at one pitch. */
function voice(midi: number, seconds: number): Float32Array {
	const out = new Float32Array(Math.round(seconds * RATE));
	const period = RATE / hertz(midi);
	for (let k = 0; k * period < out.length; k++)
		for (let i = 0; i < 160; i++) {
			const n = Math.round(k * period) + i;
			if (n < out.length)
				out[n] += 0.4 * Math.exp(-i / 40) * Math.sin((2 * Math.PI * 700 * i) / RATE + 0.5);
		}
	return out;
}
const flat = (midi: number, seconds: number) =>
	new Float32Array(Math.ceil(seconds / HOP)).fill(midi);

/** Its pitch by where it is most like itself, near `about`. */
function pitchOf(x: Float32Array, from: number, about: number): number {
	const a = Math.round(from * RATE);
	const n = 2400;
	const like = (d: number) => {
		let s = 0;
		for (let i = a; i < a + n; i++) s += x[i] * x[i + d];
		return s;
	};
	const period = RATE / hertz(about);
	let best = Math.round(period);
	for (let d = Math.round(period * 0.8); d < period * 1.25; d++) if (like(d) > like(best)) best = d;
	// between the samples
	const [l, m, r] = [like(best - 1), like(best), like(best + 1)];
	const at = best + (l - r) / (2 * (l - 2 * m + r));
	return 69 + 12 * Math.log2(RATE / at / 440);
}
const straight = (from: number, to: number): Knot[] => [
	{ out: 0, src: 0 },
	{ out: to, src: from }
];

describe('stretchVoice', () => {
	const sound = voice(60, 1);
	const marks = marksOf(sound, RATE, flat(60, 1), HOP);

	it('finds every period, once', () => {
		expect(marks.voiced.filter(Boolean).length / marks.voiced.length).toBeGreaterThan(0.97);
		const steps = marks.at.slice(1, -2).map((x, i) => marks.at[i + 2] - x);
		const period = RATE / hertz(60);
		for (const step of steps) expect(Math.abs(step - period)).toBeLessThan(2);
	});

	it('gives back the samples where nothing changes', () => {
		const same = stretchVoice(sound, RATE, marks, straight(1, 1), null, 1);
		// between the first mark and the last
		for (let i = 400; i < sound.length - 800; i++) expect(same[i]).toBeCloseTo(sound[i], 5);
		const told = stretchVoice(sound, RATE, marks, straight(1, 1), () => 60, 1, 0.05);
		for (let i = 400; i < sound.length - 800; i++) expect(told[i]).toBeCloseTo(sound[i], 5);
	});

	it.each([0.6, 1.5, 3])('is %f times as long at the same pitch', (times) => {
		const long = stretchVoice(sound, RATE, marks, straight(1, times), null, times);
		expect(long).toHaveLength(Math.ceil(times * RATE));
		const loud = loudnessOf(long, RATE);
		// it sounds to the end
		expect(loud[loud.length - 12]).toBeGreaterThan(loud[loud.length >> 1] - 6);
		expect(Math.abs(pitchOf(long, times / 3, 60) - 60)).toBeLessThan(0.1);
	});

	it.each([55, 59, 62, 67])('is moved from 60 to %i without a change of length', (midi) => {
		const moved = stretchVoice(sound, RATE, marks, straight(1, 1), () => midi, 1);
		expect(moved).toHaveLength(RATE);
		expect(Math.abs(pitchOf(moved, 0.4, midi) - midi)).toBeLessThan(0.1);
	});

	it('is silent in a rest, and goes on after it', () => {
		const knots: Knot[] = [
			{ out: 0, src: 0 },
			{ out: 0.4, src: 0.4, rest: true },
			{ out: 0.9, src: 0.4 },
			{ out: 1.5, src: 1 }
		];
		const out = stretchVoice(sound, RATE, marks, knots, null, 1.5);
		const energy = (from: number, to: number) =>
			out.subarray(from * RATE, to * RATE).reduce((s, x) => s + x * x, 0);
		expect(energy(0.43, 0.87)).toBe(0);
		expect(energy(1, 1.4)).toBeGreaterThan(1);
	});

	it('makes the same sound every time, and none of nothing', () => {
		const once = stretchVoice(sound, RATE, marks, straight(1, 2), null, 2);
		expect(stretchVoice(sound, RATE, marks, straight(1, 2), null, 2)).toEqual(once);
		const none = new Float32Array(0);
		expect(
			stretchVoice(none, RATE, marksOf(none, RATE, none, HOP), straight(0, 1), null, 0.1)
		).toEqual(new Float32Array(2400));
	});

	it('takes noise for no voice, whatever pitch it is said to have', () => {
		let seed = 7;
		const hiss = Float32Array.from(
			{ length: RATE },
			() => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5
		);
		const { voiced } = marksOf(hiss, RATE, flat(60, 1), HOP);
		expect(voiced.filter(Boolean).length / voiced.length).toBeLessThan(0.35);
	});
});
