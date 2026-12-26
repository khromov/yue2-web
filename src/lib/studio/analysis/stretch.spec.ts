import { describe, expect, it } from 'vitest';
import { eachSpectrum } from './fft';
import {
	applyFit,
	fittedFrames,
	needsStretch,
	RATE_TOLERANCE,
	toFitted,
	toSource
} from './stretch';
import { noise, RATE, silence, sound } from './test-sounds';

/** A click train under a quiet tone; the clicks' samples. */
function clicks(seconds: number): { x: Float32Array; at: number[] } {
	const x = silence(seconds);
	const at: number[] = [];
	for (let t = 0.4; t < seconds - 0.2; t += 0.5) {
		const from = Math.round(t * RATE);
		at.push(from);
		for (let i = 0; i < 300; i++) x[from + i] += 0.8 * Math.sin(0.4 * i) * Math.exp(-i / 40);
	}
	for (let i = 0; i < x.length; i++) x[i] += 0.05 * Math.sin((2 * Math.PI * 440 * i) / RATE);
	return { x, at };
}

/** The sample near `about` where a click fits best. */
function clickNear(y: Float32Array, about: number): number {
	let best = -Infinity;
	let found = 0;
	for (let from = Math.round(about) - 500; from <= about + 500; from++) {
		let sum = 0;
		for (let i = 0; i < 200; i++) sum += (y[from + i] ?? 0) * Math.sin(0.4 * i) * Math.exp(-i / 40);
		if (sum > best) [best, found] = [sum, from];
	}
	return found;
}

/** Hz of the tone between two samples, by its upward crossings of 0. */
function pitchOf(y: Float32Array, from: number, to: number): number {
	const ups: number[] = [];
	for (let i = from + 1; i < to; i++)
		if (y[i - 1] < 0 && y[i] >= 0) ups.push(i - 1 + y[i - 1] / (y[i - 1] - y[i]));
	return ((ups.length - 1) * RATE) / (ups[ups.length - 1] - ups[0]);
}

describe('applyFit', () => {
	const { x, at } = clicks(8);

	for (const [offset, rate, from] of [
		[0, 1.012, 0],
		[0.137, 0.985, 0],
		[0.1, 1.03, 2.345],
		[0.2, 0.97, -0.15],
		[0.12, 1.0008, 0.3]
	]) {
		it(`puts every sound where the fit says: offset ${offset}, rate ${rate}, from ${from}`, async () => {
			const fit = { offset, rate, confidence: 1 };
			const [y] = await applyFit(sound(x), fit, { from });
			expect(y.length).toBe(fittedFrames(sound(x), fit, from));
			let heard = 0;
			for (const a of at) {
				const want = (toFitted(fit, a / RATE) - from) * RATE;
				if (want < 600 || want > y.length - 900) continue;
				heard++;
				expect(Math.abs(clickNear(y, want) - want) / RATE).toBeLessThan(0.0015);
			}
			expect(heard).toBeGreaterThan(8);
			// Between two clicks the tone is what it was, without a gap
			for (const t of [3.05, 3.55, 4.05, 4.55, 5.05]) {
				const quiet = Math.round((toFitted(fit, t) - from) * RATE);
				expect(pitchOf(y, quiet, quiet + 0.3 * RATE)).toBeCloseTo(440, 0);
			}
		});
	}

	it('is itself from the first sample on, wherever it starts', async () => {
		const tone = silence(4).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 400 * i) / RATE));
		const [y] = await applyFit(sound(tone), { offset: 0, rate: 1.02, confidence: 1 }, { from: 2 });
		const level = (from: number) =>
			Math.sqrt(y.slice(from, from + 480).reduce((s, v) => s + v * v, 0) / 480);
		for (const from of [0, 480, 960, 4800]) expect(level(from)).toBeCloseTo(0.3 / Math.SQRT2, 2);
	});

	it('makes exactly as many samples as asked, silence past the ends', async () => {
		const fit = { offset: 0, rate: 1.01, confidence: 1 };
		const [y] = await applyFit(sound(x), fit, { from: 7.5, frames: RATE });
		expect(y.length).toBe(RATE);
		expect(y.slice(-RATE / 4).every((v) => Math.abs(v) < 1e-4)).toBe(true);
		const [none] = await applyFit(sound(x), fit, { frames: 0 });
		expect(none.length).toBe(0);
	});

	it('keeps the channels apart, and together in time', async () => {
		const fit = { offset: 0.05, rate: 0.985, confidence: 1 };
		const left = x.map((v) => v * 0.5);
		const [l, r] = await applyFit(sound(left, x), fit);
		const middle = Math.round(3 * RATE);
		const level = (y: Float32Array) =>
			Math.sqrt(y.slice(middle, middle + RATE).reduce((s, v) => s + v * v, 0) / RATE);
		expect(level(l) / level(r)).toBeCloseTo(0.5, 2);
		const want = toFitted(fit, at[6] / RATE) * RATE;
		expect(clickNear(l, want)).toBe(clickNear(r, want));
	});

	it('gives the same samples every time', async () => {
		const fit = { offset: 0, rate: 1.02, confidence: 1 };
		const a = await applyFit(sound(x, x), fit, { frames: RATE });
		await applyFit(sound(x), { ...fit, rate: 0.98 }, { frames: RATE });
		expect(await applyFit(sound(x, x), fit, { frames: RATE })).toEqual(a);
	});

	it('only moves a sound whose rate is as good as 1, to the sample', async () => {
		const fit = { offset: 0.01, rate: 1 + 0.9 * RATE_TOLERANCE, confidence: 1 };
		expect(needsStretch(fit)).toBe(false);
		expect(needsStretch({ ...fit, rate: 1 - 1.1 * RATE_TOLERANCE })).toBe(true);
		const from = 4;
		const [y] = await applyFit(sound(x), fit, { from, frames: 1000 });
		const first = Math.round(toSource(fit, from) * RATE);
		expect(y).toEqual(x.slice(first, first + 1000));
		// Before the sound there is silence, and none of it is lost
		const [early] = await applyFit(sound(x), { ...fit, offset: 0 }, { from: -0.01, frames: 960 });
		expect(early.slice(0, 480).every((v) => v === 0)).toBe(true);
		expect(early.slice(480)).toEqual(x.slice(0, 480));
	});

	it('says how far it is', async () => {
		const seen: number[] = [];
		const onProgress = (f: number) => seen.push(f);
		await applyFit(sound(x), { offset: 0, rate: 1.01, confidence: 1 }, { onProgress });
		expect(seen.length).toBeGreaterThan(5);
		expect(seen).toEqual(seen.toSorted((a, b) => a - b));
		expect(seen.at(-1)).toBe(1);
	});

	it('leaves the globals it borrows as they were', async () => {
		await applyFit(sound(x), { offset: 0, rate: 1.01, confidence: 1 }, { frames: 10 });
		for (const name of ['AudioWorkletProcessor', 'registerProcessor', 'sampleRate'])
			expect(name in globalThis).toBe(false);
	});

	it('keeps the highs, however little it stretches', async () => {
		const random = noise(3);
		const hiss = silence(6).map(() => 0.2 * random());
		/** The energy from 16 to 21 kHz of the seconds 1 to 5. */
		const highs = (y: Float32Array) => {
			let sum = 0;
			eachSpectrum(y.slice(RATE, 5 * RATE), { size: 2048, hop: 1024 }, (m) => {
				for (let k = 683; k < 896; k++) sum += m[k] * m[k];
			});
			return sum;
		};
		const before = highs(hiss);
		for (const off of [0.0006, 0.001, 0.0014, 0.0016, 0.002, 0.01])
			for (const rate of [1 - off, 1 + off]) {
				const [y] = await applyFit(sound(hiss), { offset: 0, rate, confidence: 1 });
				expect(Math.abs(10 * Math.log10(highs(y) / before))).toBeLessThan(0.5);
			}
	});

	it('plays a sound that is next to right a hair faster, exactly in place', async () => {
		for (const hz of [100, 3000, 18000]) {
			const wave = (t: number) => 0.5 * Math.sin(2 * Math.PI * hz * t);
			const tone = silence(3).map((_, i) => wave(i / RATE));
			const fit = { offset: 0.0103, rate: 1.0009, confidence: 1 };
			const [y] = await applyFit(sound(tone), fit, { from: 0.5 });
			expect(y.length).toBe(fittedFrames(sound(tone), fit, 0.5));
			let worst = 0;
			for (let n = 0; n < 2 * RATE; n++)
				worst = Math.max(worst, Math.abs(y[n] - wave(toSource(fit, 0.5 + n / RATE))));
			expect(worst).toBeLessThan(1e-4);
		}
	});
});
