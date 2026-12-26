import { describe, expect, it } from 'vitest';
import { HOP, LATENT_DIM, SAMPLE_RATE } from '../../yue2/constants';
import {
	CROSS,
	framesAfter,
	knownLatents,
	spliceLatents,
	spliceSound,
	spliceTokens
} from './splice';

const ramp = (n: number, from: number) => Array.from({ length: n }, (_, i) => from + i);

/** Planar stereo, every sample its own. */
function sound(frames: number, seed: number): Float32Array {
	let s = seed;
	return Float32Array.from({ length: 2 * frames * HOP }, () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32 - 0.5;
	});
}

const channel = (planar: Float32Array, c: number, from: number, to: number) =>
	planar.slice((c * planar.length) / 2 + from, (c * planar.length) / 2 + to);

describe('tokens and latents', () => {
	it('puts the stretch between what was there', () => {
		const old = ramp(10, 0);
		const draft = [0, 1, 2, ...ramp(9, 100)];
		expect(spliceTokens(draft, old, { from: 3, to: 6, resume: 6 })).toEqual([
			0, 1, 2, 100, 101, 102, 6, 7, 8, 9
		]);
		// longer than what it takes the place of, and at the end
		expect(spliceTokens(draft, old, { from: 3, to: 7, resume: 5 })).toHaveLength(12);
		expect(spliceTokens(draft, old, { from: 3, to: 5, resume: null })).toEqual([0, 1, 2, 100, 101]);
	});

	it('does the same with latents, and knows all but the stretch', () => {
		const old = Float32Array.from(ramp(10 * LATENT_DIM, 1));
		const fresh = new Float32Array(4 * LATENT_DIM).fill(-1);
		const cut = { from: 3, to: 7, resume: 5 };
		const out = spliceLatents(fresh, old, cut);
		expect(out).toHaveLength(framesAfter(cut, 10) * LATENT_DIM);
		expect(out.slice(0, 3 * LATENT_DIM)).toEqual(old.slice(0, 3 * LATENT_DIM));
		expect(out.slice(3 * LATENT_DIM, 7 * LATENT_DIM)).toEqual(fresh);
		expect(out.slice(7 * LATENT_DIM)).toEqual(old.slice(5 * LATENT_DIM));
		const known = knownLatents(old, cut, 2, 9);
		expect(known.slice(0, LATENT_DIM)).toEqual(old.slice(2 * LATENT_DIM, 3 * LATENT_DIM));
		expect(known.slice(LATENT_DIM, 5 * LATENT_DIM).every((v) => v === 0)).toBe(true);
		expect(known.slice(5 * LATENT_DIM)).toEqual(old.slice(5 * LATENT_DIM, 7 * LATENT_DIM));
	});
});

describe('sound', () => {
	const old = sound(20, 1);
	// painted for [5, 12) with two frames more on each side
	const made = { audio: sound(11, 2), audioFrom: 3, audioFrames: 11 };

	it('leaves every sample outside the stretch as it was, on both channels', () => {
		for (const cut of [
			{ from: 5, to: 12, resume: 12 },
			{ from: 5, to: 12, resume: 9 }
		]) {
			const out = spliceSound(made, old, cut);
			expect(out).toHaveLength(2 * framesAfter(cut, 20) * HOP);
			for (const c of [0, 1]) {
				expect(channel(out, c, 0, 5 * HOP)).toEqual(channel(old, c, 0, 5 * HOP));
				expect(channel(out, c, 12 * HOP, out.length / 2)).toEqual(
					channel(old, c, cut.resume * HOP, 20 * HOP)
				);
				expect(channel(out, c, 5 * HOP + CROSS, 12 * HOP - CROSS)).toEqual(
					channel(made.audio, c, 2 * HOP + CROSS, 9 * HOP - CROSS)
				);
			}
		}
	});

	it('crosses from the one to the other at the same loudness, however alike they are', () => {
		const power = (x: Float32Array) => x.reduce((sum, v) => sum + v * v, 0) / x.length;
		const cut = { from: 5, to: 12, resume: 12 };
		const mixed = spliceSound(made, old, cut);
		const middle = channel(mixed, 0, 5 * HOP + CROSS / 4, 5 * HOP + (3 * CROSS) / 4);
		expect(power(middle)).toBeGreaterThan(0.8 / 12);
		expect(power(middle)).toBeLessThan(1.2 / 12);
		// the same sound twice comes out as itself
		const same = { audio: old.slice(), audioFrom: 0, audioFrames: 20 };
		const out = spliceSound(same, old, cut);
		expect(Math.max(...out.map((v, i) => Math.abs(v - old[i])))).toBeLessThan(1e-6);
	});

	it('begins and ends each crossfade with the sound beside it', () => {
		// slow enough for neighbours to be alike: 1 for the old sound, -1 for what is painted
		const flat = (frames: number, level: number) => new Float32Array(2 * frames * HOP).fill(level);
		const cut = { from: 5, to: 12, resume: 9 };
		const out = spliceSound(
			{ audio: flat(11, -1), audioFrom: 3, audioFrames: 11 },
			flat(20, 1),
			cut
		);
		const at = (i: number) => out[i];
		expect(at(5 * HOP)).toBeCloseTo(1, 2);
		expect(at(5 * HOP + CROSS / 2)).toBeCloseTo(0, 2);
		expect(at(5 * HOP + CROSS - 1)).toBeCloseTo(-1, 2);
		expect(at(12 * HOP - CROSS)).toBeCloseTo(-1, 2);
		expect(at(12 * HOP - CROSS / 2)).toBeCloseTo(0, 2);
		expect(at(12 * HOP - 1)).toBeCloseTo(1, 2);
	});

	it('goes up to the first sample of the old song at its own level, with no jump there', () => {
		const flat = (frames: number, level: number) => new Float32Array(2 * frames * HOP).fill(level);
		const cut = { from: 0, to: 7, resume: 0 };
		const before = { audio: flat(9, 0.5), audioFrom: 0, audioFrames: 9 };
		// as loud on both sides: nothing is heard of the cut
		const level = spliceSound(before, flat(20, 0.5), cut);
		expect([Math.min(...level), Math.max(...level)]).toEqual([0.5, 0.5]);
		const other = spliceSound(before, flat(20, 0.3), cut);
		for (const c of [0, 1]) {
			const join = channel(other, c, 7 * HOP - CROSS, 7 * HOP + 1);
			expect(join[0]).toBeCloseTo(0.5, 3);
			expect(join.at(-1)).toBeCloseTo(0.3);
			const steps = join.slice(1).map((x, i) => Math.abs(x - join[i]));
			expect(Math.max(...steps)).toBeLessThan(0.001);
		}
	});

	it('stops before a song that begins in silence, never louder than it was', () => {
		const cut = { from: 0, to: 7, resume: 0 };
		for (const hz of [60, 440, 1000]) {
			// cut where it is at its top, as a real sound may be
			const top = (i: number) =>
				0.8 * Math.cos((2 * Math.PI * hz * (i - 7 * HOP + 1)) / SAMPLE_RATE);
			const audio = Float32Array.from({ length: 2 * 9 * HOP }, (_, i) => top(i % (9 * HOP)));
			const out = spliceSound(
				{ audio, audioFrom: 0, audioFrames: 9 },
				new Float32Array(2 * 20 * HOP),
				cut
			);
			for (const c of [0, 1]) {
				const [was, is] = [channel(audio, c, 0, 7 * HOP), channel(out, c, 0, 7 * HOP)];
				expect(is.every((x, i) => Math.abs(x) <= Math.abs(was[i]))).toBe(true);
				expect(is.at(-1)).toBeCloseTo(0);
				// all but its last moment is as it was made
				const whole = 7 * HOP - CROSS / 2;
				expect(is.slice(0, whole)).toEqual(was.slice(0, whole));
			}
		}
	});

	it('ends with the stretch when nothing follows', () => {
		const out = spliceSound(made, old, { from: 5, to: 12, resume: null });
		expect(out).toHaveLength(2 * 12 * HOP);
		expect(channel(out, 1, 11 * HOP, 12 * HOP)).toEqual(channel(made.audio, 1, 8 * HOP, 9 * HOP));
	});
});
