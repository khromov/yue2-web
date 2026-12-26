// Events against an even grid of eighth notes: how well they lie on it, which tempo and which place
// of the grid they speak for, and how steadily. fit.ts and tempo.ts are built on it.

import type { OnsetEvent } from './onset';

/** How exactly a player hits the grid, in seconds. */
const SPREAD = 0.014;
const PHASES = 32;
const TABLE = 512;

/**
 * How likely an event is at each place between two eighth notes, against anywhere: on the eighth
 * mostly, halfway (a sixteenth) sometimes, and now and then anywhere.
 */
export function gridTable(eighth: number): Float64Array {
	const spread = Math.min(SPREAD, eighth / 8);
	const bell = (x: number) =>
		Math.exp(-0.5 * (x / spread) ** 2) / (spread * Math.sqrt(2 * Math.PI));
	const table = new Float64Array(TABLE);
	for (let i = 0; i < TABLE; i++) {
		const x = (i / TABLE) * eighth;
		const on = bell(x) + bell(x - eighth);
		const between = bell(x - eighth / 2);
		table[i] = Math.log((0.5 * on + 0.15 * between) * eighth + 0.35);
	}
	return table;
}

export function gridEvidence(
	events: readonly OnsetEvent[],
	offset: number,
	slot: number,
	table: Float64Array
): number {
	let sum = 0;
	for (const e of events) {
		const x = (e.time - offset) / slot;
		sum += e.weight * table[((x - Math.floor(x)) * TABLE) | 0];
	}
	return sum;
}

/** The rates the onsets speak for, each with its best offset within one eighth. */
export function rateLobes(
	events: readonly OnsetEvent[],
	eighth: number,
	seconds: number,
	reach: number,
	table: Float64Array
): { rate: number; offset: number; grid: number }[] {
	const weight = events.reduce((s, e) => s + e.weight, 0);
	// A step moves the far end of the sound by no more than the spread
	const step = SPREAD / Math.max(seconds, 1);
	const steps = Math.ceil(reach / step);
	const found: { rate: number; offset: number; grid: number }[] = [];
	for (let i = -steps; i <= steps; i++) {
		const rate = 1 + i * step;
		const slot = eighth * rate;
		let best = { rate, offset: 0, grid: -Infinity };
		for (let p = 0; p < PHASES; p++) {
			const offset = (p / PHASES) * slot;
			const grid = gridEvidence(events, offset, slot, table);
			if (grid > best.grid) best = { rate, offset, grid };
		}
		found.push(best);
	}
	// Peaks only, a few steps apart, the best thirty
	const lobes = found.filter((a, i) => {
		for (let j = Math.max(0, i - 3); j <= Math.min(found.length - 1, i + 3); j++)
			if (found[j].grid > a.grid || (found[j].grid === a.grid && j < i)) return false;
		return true;
	});
	return lobes
		.sort((a, b) => b.grid - a.grid)
		.slice(0, 30)
		.flatMap((lobe) => {
			// In a stream of sixteenths every other one could be the eighths. Which of them are more
			// is a habit of the music, the same in every bar: it counts for less than so many events
			const slot = eighth * lobe.rate;
			const offset = (lobe.offset + slot / 2) % slot;
			const grid = gridEvidence(events, offset, slot, table);
			if (grid < 0.3 * weight) return [lobe];
			return [lobe, { ...lobe, offset, grid: lobe.grid - 0.35 * (lobe.grid - grid) }];
		});
}

/** Offset and rate again from the events that lie on the grid, by least squares. */
export function refine(
	events: readonly OnsetEvent[],
	from: number,
	fromRate: number,
	eighth: number,
	seconds: number
): { offset: number; rate: number } {
	let offset = from;
	let rate = fromRate;
	for (const width of [0.03, 0.02, 0.015]) {
		let [sw, sx, sy, sxx, sxy] = [0, 0, 0, 0, 0];
		for (const e of events) {
			const x = (e.time - offset) / (eighth * rate);
			const n = Math.round(x * 2) / 2;
			const off = (x - n) * eighth * rate;
			const w = e.weight * (n % 1 === 0 ? 1 : 0.3) * Math.exp(-0.5 * (off / width) ** 2);
			sw += w;
			sx += w * n;
			sy += w * e.time;
			sxx += w * n * n;
			sxy += w * n * e.time;
		}
		const spread = sw * sxx - sx * sx;
		if (spread <= 0) break;
		const slope = (sw * sxy - sx * sy) / spread;
		// A few events cannot move it far from what all of them said
		if (Math.abs(slope / eighth - fromRate) * seconds > 0.06) break;
		rate = slope / eighth;
		offset = (sy - slope * sx) / sw;
	}
	return { offset, rate };
}

/** How far each stretch of eight beats is from the grid: the median, in seconds. */
export function strayOf(
	events: readonly OnsetEvent[],
	offset: number,
	slot: number,
	seconds: number
): number {
	const length = 16 * slot;
	const strays: number[] = [];
	for (let from = 0; from + length / 2 < seconds; from += length / 2) {
		let [re, im, sum] = [0, 0, 0];
		for (const e of events) {
			if (e.time < from || e.time >= from + length) continue;
			const a = (2 * Math.PI * (e.time - offset)) / slot;
			re += e.weight * Math.cos(a);
			im += e.weight * Math.sin(a);
			sum += e.weight;
		}
		if (sum > 1.5) strays.push(Math.abs((Math.atan2(im, re) / (2 * Math.PI)) * slot));
	}
	if (!strays.length) return Infinity;
	strays.sort((a, b) => a - b);
	return strays[strays.length >> 1];
}

/**
 * How much more the even eighths are stressed than the odd ones, -1..1: where the beats are, the
 * other way round when below 0.
 */
export function stressOn(events: readonly OnsetEvent[], offset: number, slot: number): number {
	let [even, odd] = [0, 0];
	for (const e of events) {
		const x = (e.time - offset) / slot;
		const n = Math.round(x);
		if (Math.abs(x - n) >= 0.15) continue;
		if (n % 2 === 0) even += e.stress;
		else odd += e.stress;
	}
	return even + odd > 0 ? (even - odd) / (even + odd) : 0;
}

/** Eighths that are looked at together, and into how many steps each is divided. */
export const BAR = 8;
export const STEPS = 12;
/** As far as a bar is looked for from where the grid has it, in such steps. */
const AWAY = 2 * STEPS;
/** What it takes to believe that the music moves against the grid (log-likelihood). */
const MOVE = 6;
/** A bar this many seconds off is out of time. */
const OUT = 0.04;

/**
 * How much of a sound keeps other time than the grid, 0..1: a piece put in or left out, or another
 * tempo from somewhere on. The likeliest course through all bars (of eight eighths from `offset`),
 * each where its events lie on the grid and it is most `alike` what is written, if anything is.
 */
export function astray(
	events: readonly OnsetEvent[],
	offset: number,
	slot: number,
	bars: { first: number; last: number },
	alike: (bar: number, step: number) => number = () => 0
): number {
	const table = gridTable(slot);
	const width = 2 * AWAY + 1;
	const count = bars.last - bars.first + 1;
	if (count < 2) return 0;
	let costs = Float64Array.from({ length: width }, (_, i) => (i === AWAY ? 0 : MOVE));
	const from: Uint8Array[] = [];
	const weights: number[] = [];
	for (let b = bars.first; b <= bars.last; b++) {
		// A little early: what belongs to its first eighth may come before it
		const begin = offset + (b * BAR - 0.5) * slot;
		const own = events.filter((e) => e.time >= begin && e.time < begin + BAR * slot);
		weights.push(own.reduce((s, e) => s + e.weight, 0));
		const least = costs.reduce((a, c, i) => (c < costs[a] ? i : a), 0);
		const next = new Float64Array(width);
		const back = new Uint8Array(width);
		for (let i = 0; i < width; i++) {
			let [best, cost] = [i, costs[i]];
			const reach = (j: number, price: number) => {
				if (costs[j] + price < cost) [best, cost] = [j, costs[j] + price];
			};
			// It may drift by a step a bar for little
			if (i > 0) reach(i - 1, 1);
			if (i < width - 1) reach(i + 1, 1);
			reach(least, MOVE);
			const step = i - AWAY;
			back[i] = best;
			next[i] =
				cost - gridEvidence(own, offset + (step * slot) / STEPS, slot, table) - alike(b, step);
		}
		from.push(back);
		costs = next;
	}
	let at = costs.reduce((a, c, i) => (c < costs[a] ? i : a), 0);
	let [out, all] = [0, 0];
	for (let b = count - 1; b >= 0; b--) {
		if ((Math.abs(at - AWAY) * slot) / STEPS > OUT) out += weights[b];
		all += weights[b];
		at = from[b][at];
	}
	return all > 0 ? out / all : 0;
}

/** 0 at `from` and before, 1 at `to` and after. */
export function ramp(x: number, from: number, to: number): number {
	return Math.min(1, Math.max(0, (x - from) / (to - from)));
}
