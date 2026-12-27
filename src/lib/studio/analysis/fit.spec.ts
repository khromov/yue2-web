import { describe, expect, it } from 'vitest';
import type { ChordSpan, Fit } from '../model';
import { findFit, measureFit } from './fit';
import { band, noise, pluck, RATE, silence, sing, sound } from './test-sounds';

const spans = (names: string, beats = 4): ChordSpan[] =>
	names.split(' ').map((chord) => ({ chord, beats }));
const SONG = spans('Am F C G Dm Am E Am F G C E');
const FOUR = { beats: 4, unit: 4 } as const;
const score = { tempo: 100, meter: FOUR, chords: SONG };

/** How far apart two fits put the beats, at the start and at the end of a sound, in ms. */
function apart(a: Fit, b: { offset: number; rate: number }, beats: number, tempo: number) {
	const at = (f: { offset: number; rate: number }, n: number) =>
		f.offset + (n * 60 * f.rate) / tempo;
	return 1000 * Math.max(Math.abs(at(a, 0) - at(b, 0)), Math.abs(at(a, beats) - at(b, beats)));
}

describe('findFit', () => {
	for (const [offset, rate] of [
		[0, 1],
		[0.13, 1],
		[-0.04, 1.004],
		[0.09, 0.9874],
		[0.06, 1.0252]
	]) {
		it(`finds a band ${offset * 1000} ms late at ${rate} of the tempo, start to end`, () => {
			const fit = findFit(sound(band({ ...score, offset, rate })), score);
			expect(apart(fit, { offset, rate }, 48, 100)).toBeLessThan(4);
			expect(fit.confidence).toBeGreaterThan(0.8);
		});
	}

	for (const [tempo, meter, chords] of [
		[62, FOUR, spans('C G Am F C G')],
		[174, FOUR, spans('Em C G D Em C Am B Em C G D')],
		[132, { beats: 3, unit: 4 } as const, spans('D Bm G A D Bm Em A D G A D', 3)],
		[90, { beats: 6, unit: 8 } as const, spans('G Em C D G Em Am D', 3)]
	] as const) {
		it(`works at ${tempo} beats a minute in ${meter.beats}/${meter.unit}`, () => {
			const beats = chords.reduce((s, c) => s + c.beats, 0);
			const truth = { offset: 0.07, rate: 1.006 };
			const played = band({ tempo, chords, bar: meter.beats === 4 ? 4 : 3, ...truth });
			const fit = findFit(sound(played), { tempo, meter, chords });
			expect(apart(fit, truth, beats, tempo)).toBeLessThan(10);
			expect(fit.confidence).toBeGreaterThan(0.7);
		});
	}

	it('tells by the chords that the intro was left out', () => {
		// Four bars gone: the sound starts where bar 5 should be
		const played = band({ ...score, chords: SONG.slice(4), offset: 0.05 });
		const fit = findFit(sound(played), score);
		expect(apart(fit, { offset: 0.05 - 9.6, rate: 1 }, 48, 100)).toBeLessThan(10);
	});

	it('tells the eighth a band sets off on by its chords, against the usual', () => {
		const truth = { offset: 0.33, rate: 1 };
		const fit = findFit(sound(band({ ...score, ...truth })), score);
		expect(apart(fit, truth, 48, 100)).toBeLessThan(8);
	});

	it('makes do with drums alone when they are the only thing there', () => {
		const empty = spans('', 48);
		const truth = { offset: 0.08, rate: 0.993 };
		const drums = sound(band({ ...score, chords: empty, ...truth }));
		const fit = findFit(drums, { ...score, chords: [] });
		expect(apart(fit, truth, 48, 100)).toBeLessThan(8);
		// Bars without a chord say as little as no bars
		const rests = findFit(drums, { ...score, chords: empty });
		expect(rests.confidence).toBeCloseTo(fit.confidence, 1);
	});

	it('hears by the kick and the snare which of two likely eighths the drums set off on', () => {
		// 0.05 s early would be a little less unusual than 0.25 s late
		const drums = sound(band({ ...score, chords: spans('', 48), offset: 0.25 }));
		expect(findFit(drums, { ...score, chords: [] }).offset).toBeCloseTo(0.25, 2);
	});

	it('finds the beat of drums that stop before the score does', () => {
		const truth = { offset: 0.06, rate: 1.01 };
		const drums = sound(band({ ...score, ...truth, chords: spans('', 40) }));
		// With rests written for them, or the chords of the band they play in
		for (const chords of [spans('', 48), SONG]) {
			const fit = findFit(drums, { ...score, chords });
			expect(apart(fit, truth, 40, 100)).toBeLessThan(8);
			expect(fit.confidence).toBeGreaterThan(0.35);
		}
	});

	it('knows a line on one pitch by its rhythm', () => {
		const starts = [
			0, 1.5, 2, 3.5, 4, 5.5, 6.5, 8, 9.5, 10, 11.5, 12, 13, 14.5, 16, 17.5, 18, 19.5
		];
		const notes = starts.map((start) => ({ start, length: 0.5, pitch: 45, velocity: 0.8 }));
		// An eighth later than usual: only the pattern says so
		const truth = { offset: 0.35, rate: 1 };
		const x = silence(13);
		for (const n of notes) pluck(x, truth.offset + n.start * 0.6, n.pitch, 0.3, 0.3);
		const fit = findFit(sound(x), { ...score, chords: [], notes });
		expect(apart(fit, truth, 20, 100)).toBeLessThan(10);
	});

	it('uses the written line for a voice on its own', () => {
		const tune = [69, 72, 71, 69, 65, 69, 72, 69, 67, 72, 74, 76, 74, 71, 69, 67];
		const notes = tune.map((pitch, i) => ({ start: i * 1.5, length: 1.25, pitch, velocity: 0.8 }));
		const [offset, rate] = [0.1, 0.978];
		const at = (b: number) => offset + b * 0.6 * rate;
		const sung = notes.map((n) => ({
			start: at(n.start),
			end: at(n.start + n.length),
			pitch: n.pitch - 12,
			slide: 1
		}));
		const fit = findFit(sound(sing(sung, 16)), { ...score, chords: [], notes });
		expect(apart(fit, { offset, rate }, 24, 100)).toBeLessThan(45);
		expect(fit.confidence).toBeGreaterThan(0.15);
	});

	describe('shows no more trust than there is reason for', () => {
		/** From here on it is used without a word (findFit). */
		const SILENT = 0.7;

		it('in which turn of a loop is missing', () => {
			const loop = spans('Am F C G Am F C G Am F C G');
			const looped = { ...score, chords: loop };
			// The first turn left out or the last: the same sound
			const short = findFit(
				sound(band({ ...looped, chords: loop.slice(4), offset: 0.05 })),
				looped
			);
			expect(short.confidence).toBeLessThan(0.5);
			expect(short.confidence).toBeGreaterThan(0.15);
			const steps = (short.offset - 0.05) / 9.6;
			expect(Math.abs(steps - Math.round(steps)) * 9.6).toBeLessThan(0.01);
			// All of it there: no question
			const whole = findFit(sound(band({ ...looped, offset: 0.05 })), looped);
			expect(whole.offset).toBeCloseTo(0.05, 2);
			expect(whole.confidence).toBeGreaterThan(0.9);
		});

		it('in drums alone, where only habit tells one beat from the next', () => {
			const drums = (offset: number) =>
				findFit(sound(band({ ...score, chords: spans('', 48), offset })), { ...score, chords: [] });
			expect(drums(0.06).offset).toBeCloseTo(0.06, 2);
			expect(drums(0.06).confidence).toBeGreaterThan(0.5);
			for (const late of [0.06, 0.3, 0.36, 0.45, 0.66, 1.2]) {
				const fit = drums(late);
				expect(fit.confidence).toBeLessThan(SILENT);
				// On an eighth at least
				const steps = (fit.offset - late) / 0.3;
				expect(Math.abs(steps - Math.round(steps)) * 0.3).toBeLessThan(0.01);
			}
		});

		it('in one that keeps other time from somewhere on', () => {
			/** Bars 1 to `bars` as they should be, the others `gap` seconds late and at another rate. */
			const joined = (bars: number, gap: number, rate: number) => {
				const cut = Math.round((0.06 + bars * 2.4 + gap) * RATE);
				const rest = band({ ...score, chords: SONG.slice(bars), rate, seed: 2 });
				const x = silence((cut + rest.length) / RATE);
				const start = band({ ...score, chords: SONG.slice(0, bars), offset: 0.06 });
				x.set(start.subarray(0, Math.min(cut, start.length)));
				x.set(rest, cut);
				return measureFit(sound(x), score);
			};
			expect(joined(8, 0, 1).confidence).toBeGreaterThan(0.9);
			expect(joined(8, 0, 1).astray).toBe(0);
			for (const [bars, gap, rate] of [
				[8, 0, 1.02],
				[8, 0.12, 1],
				[6, 0.3, 1], // a whole eighth: only the chords tell
				[4, 0, 0.985]
			]) {
				const fit = joined(bars, gap, rate);
				expect(fit.astray).toBeGreaterThan(0.15);
				expect(fit.confidence).toBeLessThan(0.6);
			}
		});
	});

	describe('is not sure', () => {
		it('of a band at another tempo', () => {
			const other = band({ ...score, tempo: 113 });
			expect(findFit(sound(other), score).confidence).toBeLessThan(0.15);
		});

		it('of noise, a held chord, or nothing', () => {
			const random = noise(7);
			const hiss = silence(12).map(() => 0.1 * random());
			const pad = band({ ...score, chords: spans('Am', 24), drums: false, eighths: false });
			for (const x of [hiss, pad, silence(12), silence(0)]) {
				const fit = findFit(sound(x), score);
				expect(fit.confidence).toBeLessThan(0.15);
				// And then it changes nothing but the usual lateness
				expect(fit.rate).toBe(1);
				expect(fit.offset).toBeCloseTo(0.06);
			}
		});

		it('of notes in no time at all', () => {
			const random = noise(9);
			const free = [];
			for (let t = 0.2; t < 20; t += 0.45 + 0.35 * random())
				free.push({ start: t, end: t + 0.35, pitch: 60 + Math.round(5 * random()) });
			expect(findFit(sound(sing(free, 21)), score).confidence).toBeLessThan(0.15);
		});

		it('of a band that plays other chords, as sure as of one that plays these', () => {
			const other = band({ ...score, chords: spans('F# B D#m C# G#m F# B C# F# B C# F#') });
			const right = measureFit(sound(band(score)), score);
			const wrong = measureFit(sound(other), score);
			expect(right.harmony).toBeGreaterThan(0.7);
			expect(wrong.harmony).toBeLessThan(0.2);
			expect(wrong.confidence).toBeLessThan(0.7 * right.confidence);
		});
	});

	it('measures in seconds, whatever the sample rate and the channels', () => {
		const x = band({ ...score, offset: 0.1 });
		const half = x.filter((_, i) => i % 2 === 0);
		const fit = findFit({ channels: [half, half], sampleRate: RATE / 2 }, score);
		expect(fit.offset).toBeCloseTo(0.1, 2);
	});
});
