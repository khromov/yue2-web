import { describe, expect, it } from 'vitest';
import { PeakBuilder } from '../../audio/peaks';
import { drawLane, liftOf, noteBoxes, type Area, type ClipPicture } from './draw';

const note = (start: number, length: number, pitch: number) => ({
	start,
	length,
	pitch,
	velocity: 1
});

describe('the notes of a take in its clip', () => {
	it('lie where they are heard, high ones at the top', () => {
		const boxes = noteBoxes([note(0, 2, 60), note(4, 4, 84)], { length: 8 }, { from: 0 }, 120);
		expect(boxes).toEqual([
			{ x: 0, width: 0.25, y: 1 },
			{ x: 0.5, width: 0.5, y: 0 }
		]);
	});

	it('count from where the clip begins in the take, cut at its ends', () => {
		// a second in, two beats at 120
		const boxes = noteBoxes(
			[note(0, 1, 60), note(1, 2, 60), note(5, 4, 60), note(9, 1, 60)],
			{ length: 4 },
			{ from: 1 },
			120
		);
		expect(boxes.map((b) => [b.x, b.width])).toEqual([
			[0, 0.25],
			[0.75, 0.25]
		]);
	});

	it('keep one pitch in the middle', () => {
		const [only] = noteBoxes([note(0, 1, 60)], { length: 4 }, { from: 0 }, 100);
		expect(only.y).toBe(0.5);
		expect(noteBoxes([], { length: 4 }, { from: 0 }, 100)).toEqual([]);
	});
});

/** A canvas that writes down the columns: left, top and height of every rectangle a pixel wide. */
function pen() {
	const columns: [x: number, top: number, height: number][] = [];
	const ctx = new Proxy({} as CanvasRenderingContext2D, {
		get: (_, name) =>
			name === 'fillRect'
				? (x: number, y: number, w: number, h: number) => w === 1 && columns.push([x, y, h])
				: () => undefined,
		set: () => true
	});
	return { ctx, columns };
}

describe('the outline of a sound', () => {
	const builder = new PeakBuilder();
	builder.add([new Float32Array(48000 * 60).fill(0.5)]);
	const peaks = builder.peaks();
	const area: Area = { width: 100, height: 60, dpr: 2, top: 20 };
	const colours = { stem: '', fill: '', lit: '', text: '', bar: '', section: '', signal: '' };
	const clip = (over: Partial<ClipPicture>): ClipPicture => ({
		x: 0,
		width: 100,
		peaks,
		from: 0,
		to: 48000,
		gain: 1,
		notes: null,
		fadeIn: 0,
		fadeOut: 0,
		lit: false,
		silent: false,
		dim: false,
		...over
	});
	const drawn = (over: Partial<ClipPicture>) => {
		const { ctx, columns } = pen();
		drawLane(ctx, area, [], [clip(over)], colours);
		return columns;
	};

	it('has a column for each pixel of the screen that shows, however long the clip is', () => {
		const whole = drawn({});
		const long = drawn({ x: -40_000, width: 90_000, to: 48000 * 60 });
		expect(whole).toHaveLength(200);
		expect(long).toHaveLength(200);
		expect(Math.min(...long.map(([x]) => x))).toBe(0);
		expect(Math.max(...long.map(([x]) => x))).toBe(199);
	});

	it('is nothing for a clip out of sight', () => {
		expect(drawn({ x: 101 })).toEqual([]);
		expect(drawn({ x: -200 })).toEqual([]);
	});

	it('is as high as the sound is loud, and rises with a fade', () => {
		const height = (columns: ReturnType<typeof drawn>, x: number) =>
			columns.find((c) => c[0] === x)![2];
		const [even, louder, faded] = [drawn({}), drawn({ gain: 2 }), drawn({ fadeIn: 50 })];
		expect(height(louder, 150)).toBeGreaterThan(height(even, 150) * 1.4);
		expect(height(faded, 10)).toBeLessThan(height(even, 10) / 2);
		expect(height(faded, 150)).toBe(height(even, 150));
	});

	it('stays in its own part of the lane where two clips lie on the same bars', () => {
		const inside = (over: Partial<ClipPicture>) => {
			const columns = drawn({ height: 30, ...over });
			return [
				Math.min(...columns.map((c) => c[1])) / area.dpr,
				Math.max(...columns.map((c) => c[1] + c[2])) / area.dpr
			];
		};
		const [upper, lower] = [inside({ y: 0 }), inside({ y: 30 })];
		expect(upper[1]).toBeLessThanOrEqual(30);
		expect(lower[0]).toBeGreaterThanOrEqual(30);
		expect(lower[1]).toBeLessThanOrEqual(60);
	});

	it('does not jump against its sound while the lane is scrolled', () => {
		const b = new PeakBuilder();
		b.add([Float32Array.from({ length: 480_000 }, (_, i) => Math.sin(i / 3000) * 0.9)]);
		const wave = { peaks: b.peaks(), to: 480_000, width: 400 };
		const at = (columns: ReturnType<typeof drawn>, x: number) =>
			columns.find((c) => c[0] === x)!.slice(1);
		const [still, moved] = [drawn({ ...wave, x: -100 }), drawn({ ...wave, x: -110 })];
		expect(at(moved, 80)).toEqual(at(still, 100));
	});
});

describe('a quiet track', () => {
	const sound = (level: number) => {
		const b = new PeakBuilder();
		b.add([new Float32Array(4800).fill(level)]);
		return b.peaks();
	};

	it('is drawn as large as its loudest sound allows, one that is nearly silent stays small', () => {
		expect(liftOf([sound(0.19), sound(-0.38), null])).toBeCloseTo(2.5);
		expect(liftOf([sound(0.001)])).toBe(6);
		expect(liftOf([sound(0.99)])).toBe(1);
		expect(liftOf([null, sound(0)])).toBe(1);
	});
});
