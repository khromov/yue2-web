import { describe, expect, it } from 'vitest';
import {
	beatAt,
	CLOSEST,
	following,
	held,
	opening,
	panned,
	ticks,
	wheelPixels,
	wheelZoom,
	whole,
	withShown,
	xOf,
	zoomed,
	type TimeView
} from './time-view';

const FOUR = { beats: 4, unit: 4 } as const;
const view = (over: Partial<TimeView> = {}): TimeView => ({
	left: 0,
	scale: 10,
	width: 800,
	...over
});

describe('the view of the song', () => {
	it('leads from beats to pixels and back', () => {
		const v = view({ left: 12 });
		expect(xOf(v, 20)).toBe(80);
		expect(beatAt(v, 80)).toBe(20);
	});

	it('shows all of a song, with some room behind it', () => {
		const v = whole(160, 800);
		expect(v.left).toBe(0);
		expect(xOf(v, 160)).toBeLessThan(800);
		expect(xOf(v, 160)).toBeGreaterThan(700);
	});

	it('opens a long song where it can be read, a short one not too close', () => {
		expect(opening(520, 800).scale).toBe(3);
		expect(opening(8, 800).scale).toBe(24);
		expect(opening(160, 800)).toEqual(whole(160, 800));
	});

	it('has a scale without a song', () => {
		expect(whole(0, 800).scale).toBeGreaterThan(0);
		expect(opening(0, 0).scale).toBeGreaterThan(0);
	});

	it('zooms around the pointer', () => {
		const v = view({ left: 20 });
		const at = beatAt(v, 300);
		const closer = zoomed(v, 1.5, 300, 400);
		expect(closer.scale).toBe(15);
		expect(xOf(closer, at)).toBeCloseTo(300);
	});

	it('zooms no closer than the closest and no further than whole', () => {
		expect(zoomed(view(), 1000, 0, 400).scale).toBe(CLOSEST);
		expect(zoomed(view(), 0.001, 400, 400)).toEqual(whole(400, 800));
	});

	it('scrolls from the start to a little past the end', () => {
		expect(panned(view(), -500, 400).left).toBe(0);
		const end = panned(view(), 1e6, 400);
		expect(xOf(end, 400)).toBeCloseTo(800 - 56);
		expect(panned(view(), 100, 400).left).toBe(10);
	});

	it('is the same object when nothing has to change', () => {
		const v = view({ left: 5 });
		expect(held(v, 400)).toBe(v);
		expect(withShown(v, 10, 20, 400)).toBe(v);
		expect(following(v, 30, 400)).toBe(v);
	});

	it('brings a stretch into sight, moving no more than it has to', () => {
		const after = withShown(view(), 100, 110, 400);
		expect(xOf(after, 110)).toBeCloseTo(800 - 24);
		const before = withShown(view({ left: 200 }), 100, 110, 400);
		expect(xOf(before, 100)).toBeCloseTo(24);
	});

	it('shows the start of what is too long, but leaves a view inside it alone', () => {
		expect(xOf(withShown(view({ left: 200 }), 20, 180, 400), 20)).toBeCloseTo(24);
		const inside = view({ left: 50 });
		expect(withShown(inside, 20, 180, 400)).toBe(inside);
	});

	it('turns the page when the playhead leaves it', () => {
		const next = following(view(), 81, 400);
		expect(xOf(next, 81)).toBeCloseTo(48);
		expect(xOf(following(view({ left: 200 }), 10, 400), 10)).toBeCloseTo(48);
	});
});

describe('the wheel', () => {
	it('counts in pixels, lines or pages', () => {
		expect([wheelPixels(3, 0, 600), wheelPixels(3, 1, 600), wheelPixels(1, 2, 600)]).toEqual([
			3, 48, 600
		]);
	});

	it('zooms in upwards, out downwards, and not too far at once', () => {
		expect(wheelZoom(-10)).toBeGreaterThan(1);
		expect(wheelZoom(10) * wheelZoom(-10)).toBeCloseTo(1);
		expect(wheelZoom(-10_000)).toBeLessThan(2);
	});
});

describe('the lines', () => {
	const named = (v: TimeView) =>
		ticks(v, FOUR)
			.filter((t) => t.named)
			.map((t) => t.bar);

	it('names every bar when there is room, else every 2nd, 4th …', () => {
		expect(named(view({ width: 130 }))).toEqual([1, 2, 3, 4]);
		expect(named(view({ scale: 5, width: 130 }))).toEqual([1, 3, 5, 7]);
		expect(named(view({ scale: 2, width: 130 }))).toEqual([1, 9, 17]);
	});

	it('begins with the bar the left edge is in', () => {
		expect(ticks(view({ left: 9, width: 40 }), FOUR)[0]).toEqual({ beat: 8, bar: 3, named: true });
	});

	it('has the beats once they are far enough apart, eighths in 6/8', () => {
		expect(ticks(view({ scale: 10 }), FOUR).every((t) => t.bar !== null)).toBe(true);
		const six = ticks(view({ scale: 40, width: 119 }), { beats: 6, unit: 8 });
		expect(six.map((t) => t.beat)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
	});
});
