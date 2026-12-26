import { describe, expect, it } from 'vitest';
import {
	BARS,
	CHOICE,
	CHORUS,
	CHOSEN,
	FADERS,
	FINISHED,
	HEIGHT,
	humming,
	isBar,
	MADE,
	partWidth,
	partX,
	posesIn,
	restOf,
	RUN,
	SHAPES,
	stepsIn,
	SUNG,
	sungX,
	TAKES_Y,
	WIDTH,
	type Ink,
	type Inks
} from './figures';
import { Motion, STRIDE, type Move, type Pose } from './motion';
import { COLUMNS, STEMS } from './outline';
import { STEPS } from './steps';

/** Every colour another one, so that a shape can be told by it. */
let inks = 0;
const ink = (): Ink => [++inks, 0, 0];
const each = <K extends string>(names: readonly K[]) =>
	Object.fromEntries(names.map((n) => [n, ink()])) as Record<K, Ink>;
const INKS: Inks = {
	wave: each([...STEMS, 'strings', 'recording']),
	fill: each([...STEMS, 'strings']),
	note: ink(),
	song: ink(),
	signal: ink(),
	row: ink(),
	slot: ink(),
	cap: ink()
};
const poses = posesIn(INKS);
const steps = stepsIn(poses);
const last = (i: number) => restOf(steps[i]);
/** Everything that happens to who comes from the step before. */
const told = (i: number): readonly Move[] => [...steps[i].arrive, ...steps[i].moves];

interface Shape {
	x: number;
	y: number;
	w: number;
	h: number;
	ink: number;
}
const seen = (pose: Pose): Shape[] =>
	Array.from({ length: SHAPES }, (_, s) => [...pose.slice(s * STRIDE, (s + 1) * STRIDE)])
		.filter((v) => v[8] > 0 && v[2] > 0 && v[3] > 0)
		.map(([x, y, w, h, , r]) => ({ x, y, w, h, ink: r }));
const inksIn = (pose: Pose) => new Set(seen(pose).map((s) => s.ink));

describe('the poses', () => {
	it('are whole: every number is one, and all that is seen is inside the picture', () => {
		for (const [name, pose] of Object.entries(poses)) {
			expect([name, pose.every(Number.isFinite)]).toEqual([name, true]);
			const out = seen(pose).filter(
				({ x, y, w, h }) =>
					x - w / 2 < 38 || x + w / 2 > WIDTH - 38 || y - h / 2 < 0 || y + h / 2 > HEIGHT
			);
			expect([name, out]).toEqual([name, []]);
		}
	});

	it('are one picture for each step, reached soon and by every way', () => {
		expect(steps).toHaveLength(STEPS.length);
		steps.forEach((step, i) => {
			const ways: [Pose, readonly Move[]][] = [
				[i ? last(i - 1) : step.from, told(i)],
				[step.from, step.moves]
			];
			if (i < steps.length - 1) ways.push([last(i + 1), step.back]);
			for (const [k, [from, moves]] of ways.entries()) {
				const motion = new Motion(from);
				motion.go(moves, 0);
				// a light touch: nobody waits for a picture, least of all for one that was seen
				motion.step(k === 2 ? 900 : 4000);
				expect([i, k, motion.now]).toEqual([i, k, last(i)]);
			}
		});
	});

	it('nothing swells into a block on the way: a bar is either wide or high', () => {
		const ways = steps.flatMap((step, i): [string, Pose, readonly Move[]][] => [
			[`to ${i}`, i ? last(i - 1) : step.from, told(i)],
			...(i < steps.length - 1
				? ([[`back to ${i}`, last(i + 1), step.back]] satisfies [string, Pose, readonly Move[]][])
				: [])
		]);
		const blocks: string[] = [];
		for (const [way, from, moves] of ways) {
			const motion = new Motion(from);
			motion.go(moves, 0);
			for (let time = 0; time < 4000; time += 16) {
				motion.step(time);
				for (let s = BARS; isBar(s); s++) {
					const [w, h] = [motion.now[s * STRIDE + 2], motion.now[s * STRIDE + 3]];
					if (w > 6 && h > 16 && motion.now[s * STRIDE + 8] > 0.05)
						blocks.push(`${way}, ${time} ms: ${w.toFixed(1)} x ${h.toFixed(1)}`);
				}
			}
		}
		expect(blocks).toEqual([]);
	});
});

describe('what the pictures show', () => {
	it('a colour is an instrument: six of them once the song has come apart, none before', () => {
		const stems = STEMS.map((s) => INKS.wave[s][0]);
		expect(inksIn(last(0))).toEqual(new Set([INKS.song[0], INKS.signal[0]]));
		expect(inksIn(last(1))).toEqual(new Set([INKS.wave.vocals[0]]));
		for (const i of [2, 3, 5])
			for (const s of stems) expect([i, inksIn(last(i)).has(s)]).toEqual([i, true]);
		expect(inksIn(last(4))).toEqual(
			new Set(
				[INKS.wave.recording, INKS.wave.strings, INKS.fill.strings, INKS.note, INKS.row].map(
					(x) => x[0]
				)
			)
		);
	});

	it('every syllable stands under its own note', () => {
		const notes = new Set(seen(last(1)).map((s) => s.x - s.w / 2));
		expect([...notes]).toEqual(SUNG.map((s) => expect.closeTo(sungX(s.at), 2) as number));
	});

	it('the song comes apart where the playhead has been, and is whole ahead of it', () => {
		const motion = new Motion(last(1));
		motion.go(told(2), 0);
		for (const share of [0.25, 0.5, 0.75]) {
			motion.step(RUN.at + share * RUN.ms);
			const shapes = seen(motion.now);
			const head = shapes.find((s) => s.ink === INKS.signal[0])!.x;
			expect(head).toBeCloseTo(partX(0) + share * (partX(5) + partWidth(5) - partX(0)), 0);
			const apart = (from: number, to: number) => {
				const bars = shapes.filter((s) => s.w < 3 && s.x > from && s.x < to);
				return new Set(bars.map((s) => Math.round(s.y))).size;
			};
			expect(apart(head + 4, WIDTH)).toBe(1);
			expect(apart(0, head - 150)).toBeGreaterThan(5);
			// and no clip is open further than that
			const fills = STEMS.map((s) => INKS.fill[s][0]);
			const open = shapes.filter((s) => fills.includes(s.ink)).map((s) => s.x + s.w / 2);
			expect(Math.max(...open)).toBeLessThan(head + 1);
		}
	});

	it('takes are made one after the other, then one is chosen: the rest stays as it was', () => {
		const motion = new Motion(last(2));
		motion.go(told(3), 0);
		const wide = (y: number) =>
			Math.max(
				0,
				...seen(motion.now)
					.filter((s) => s.y === y && s.h > 20)
					.map((s) => s.w)
			);
		motion.step(MADE[1]);
		expect(TAKES_Y.map(wide)).toEqual([wide(TAKES_Y[0]), 0, 0]);
		motion.step(MADE[2]);
		expect(wide(TAKES_Y[1])).toBeCloseTo(partWidth(CHORUS), 3);
		expect(wide(TAKES_Y[2])).toBe(0);
		motion.step(CHOICE);
		expect(wide(TAKES_Y[2])).toBeCloseTo(partWidth(CHORUS), 3);

		// between what was and what is, only the framed clip has other bars
		const { tried, swapped } = poses;
		const other = new Set<number>();
		for (let s = 0; s < SHAPES; s++) {
			const [a, b] = [tried, swapped].map((p) => [...p.slice(s * STRIDE, s * STRIDE + 8)]);
			if (a.every((v, i) => v === b[i])) continue;
			other.add(a[5]);
			expect(Math.abs(a[0] - partX(CHORUS) - partWidth(CHORUS) / 2)).toBeLessThan(
				partWidth(CHORUS) / 2
			);
			expect(a[1]).toBe(swapped[CHOSEN * STRIDE + 1]);
		}
		expect(other).toEqual(new Set([INKS.wave.bass[0]]));
		// and all of it is as bright again as it was
		for (const y of seen(last(2)).map((s) => s.ink))
			expect(seen(swapped).some((s) => s.ink === y)).toBe(true);
	});

	it('a stem swells with its own fader, and the song comes out once all are set', () => {
		const motion = new Motion(last(4));
		motion.go(told(5), 0);
		const high = (layer: number) => {
			let most = 0;
			for (let c = 0; c < COLUMNS; c++) {
				const i = (BARS + layer * COLUMNS + c) * STRIDE;
				if (motion.now[i + 8] > 0) most = Math.max(most, motion.now[i + 3]);
			}
			return most;
		};
		// the second fader hasn't begun, the first one has
		motion.step(FADERS.at + FADERS.each);
		expect(high(0)).toBeGreaterThan(4);
		expect(high(1)).toBeLessThan(2);
		motion.step(FINISHED);
		expect(high(1)).toBeGreaterThan(8);
		expect(high(STEMS.length)).toBeLessThan(2);
		motion.step(4000);
		expect(high(STEMS.length)).toBeGreaterThan(80);
	});

	it('a hummed line slides and sways, and breathes', () => {
		expect(humming(0.5)).toBeNull();
		expect(humming(12)).toBeNull();
		// into a note from below, onto it, and around it
		expect(humming(1)).toBeLessThan(2);
		expect(humming(2.5)).toBeCloseTo(3, 5);
		const long = Array.from({ length: 30 }, (_, i) => humming(8.5 + i / 10)!);
		expect(Math.max(...long)).toBeGreaterThan(7.15);
		expect(Math.min(...long)).toBeLessThan(6.85);
	});
});
