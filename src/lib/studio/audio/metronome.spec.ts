import { describe, expect, it } from 'vitest';
import { clicksBetween, clickSound, countInFrames } from './metronome';
import { frameOfBeat } from './sound';

const FOUR = { beats: 4, unit: 4 } as const;

describe('clicksBetween', () => {
	it('clicks every beat, the first of the bar louder, before the start too', () => {
		const at = (from: number, to: number) => clicksBetween(FOUR, 120, from, to);
		expect(at(-48_000, 48_001)).toEqual([
			{ at: -48_000, accent: false },
			{ at: -24_000, accent: false },
			{ at: 0, accent: true },
			{ at: 24_000, accent: false },
			{ at: 48_000, accent: false }
		]);
		expect(at(96_000, 96_001)).toEqual([{ at: 96_000, accent: true }]);
		expect(at(1, 24_000)).toEqual([]);
	});

	it('goes by the note that is the beat', () => {
		const six = clicksBetween({ beats: 6, unit: 8 }, 120, 0, 96_000);
		expect(six.map((c) => c.at)).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((i) => i * 12_000));
		expect(six.filter((c) => c.accent).map((c) => c.at)).toEqual([0, 72_000]);
	});

	it('does not drift at a tempo that is no whole number of frames', () => {
		const clicks = clicksBetween(FOUR, 97, 0, 48_000 * 600);
		expect(clicks[900].at).toBe(Math.round((900 * 60 * 48_000) / 97));
	});
});

it('counts in with every click, from any bar at any tempo', () => {
	expect(countInFrames(120, 0, 8)).toBe(8 * 24_000);
	const wrong: number[][] = [];
	for (let tempo = 50; tempo <= 200; tempo++)
		for (let bar = 0; bar < 64; bar++) {
			const start = frameOfBeat(4 * bar, tempo);
			const clicks = clicksBetween(FOUR, tempo, start - countInFrames(tempo, 4 * bar, 4), start);
			if (clicks.length !== 4 || !clicks[0].accent) wrong.push([tempo, bar, clicks.length]);
		}
	expect(wrong).toEqual([]);
});

it('starts and ends a click at silence', () => {
	for (const accent of [true, false]) {
		const x = clickSound(accent);
		expect([x[0], Math.abs(x.at(-1)!)]).toEqual([0, 0]);
		expect(Math.max(...x)).toBeGreaterThan(0.2);
	}
});
