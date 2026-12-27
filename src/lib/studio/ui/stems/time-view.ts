// What of the song the timeline shows: which beat is at its left edge and how wide a beat is. All
// in quarter notes and pixels; nothing here knows of the page.

import { beatsPerBar, type Meter } from '../../model';

export interface TimeView {
	/** Quarter notes at the left edge. */
	left: number;
	/** Pixels of a quarter note. */
	scale: number;
	/** Pixels there are. */
	width: number;
}

/** The closest there is: a bar of 4/4 over half a window. */
export const CLOSEST = 160;
/** Closer than this it isn't shown by itself, however short the song. */
const COMFORTABLE = 24;
/** So wide a beat is at least when a song is opened: a section of eight bars can still be read. */
const READABLE = 3;
/** Room behind the last beat, to put something there. */
const BEHIND = 56;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export const xOf = (v: TimeView, beat: number): number => (beat - v.left) * v.scale;
export const beatAt = (v: TimeView, x: number): number => v.left + x / v.scale;

/** The scale at which `beats` just fit. */
export const wholeScale = (beats: number, width: number): number =>
	beats > 0 && width > BEHIND ? Math.min(CLOSEST, (width - BEHIND) / beats) : COMFORTABLE;

/** As far away as it goes: all of the song, and no closer than comfortable for a very short one. */
const furthest = (beats: number, width: number) => Math.min(COMFORTABLE, wholeScale(beats, width));

/** Quarter notes there are to scroll through. */
const reach = (v: TimeView, beats: number) => beats + BEHIND / v.scale;

/** Nothing before the start and no more than some room behind the end. */
export function held(v: TimeView, beats: number): TimeView {
	const scale = clamp(v.scale, furthest(beats, v.width), CLOSEST);
	const next = { ...v, scale };
	const left = clamp(v.left, 0, Math.max(0, reach(next, beats) - v.width / scale));
	return left === v.left && scale === v.scale ? v : { ...next, left };
}

/** All of the song. */
export const whole = (beats: number, width: number): TimeView => ({
	left: 0,
	scale: wholeScale(beats, width),
	width
});

/** How a song is first shown: all of it, unless that would be too small to read. */
export const opening = (beats: number, width: number): TimeView =>
	held({ left: 0, width, scale: clamp(wholeScale(beats, width), READABLE, COMFORTABLE) }, beats);

/** Closer (above 1) or further away; the beat under `x` stays there. */
export function zoomed(v: TimeView, factor: number, x: number, beats: number): TimeView {
	const scale = clamp(v.scale * factor, furthest(beats, v.width), CLOSEST);
	return held({ ...v, scale, left: beatAt(v, x) - x / scale }, beats);
}

export const panned = (v: TimeView, pixels: number, beats: number): TimeView =>
	held({ ...v, left: v.left + pixels / v.scale }, beats);

/** The view with a stretch in it: as it is when the stretch shows, else moved no more than needed. */
export function withShown(v: TimeView, from: number, to: number, beats: number): TimeView {
	const margin = Math.min(24, v.width / 8) / v.scale;
	const seen = v.width / v.scale;
	if (from - margin < v.left || to - from + 2 * margin > seen) {
		// too long to show whole: its start, unless it fills the view already
		if (from <= v.left && to >= v.left + seen) return v;
		return held({ ...v, left: from - margin }, beats);
	}
	return to + margin > v.left + seen ? held({ ...v, left: to + margin - seen }, beats) : v;
}

/** While it plays: the next page once the playhead has left this one. */
export function following(v: TimeView, beat: number, beats: number): TimeView {
	const x = xOf(v, beat);
	return x >= 0 && x <= v.width - 8 ? v : held({ ...v, left: beat - 48 / v.scale }, beats);
}

/** Wheel movement in pixels, whatever the wheel counts in. */
export function wheelPixels(delta: number, mode: number, page: number): number {
	return mode === 1 ? delta * 16 : mode === 2 ? delta * page : delta;
}

/** How much closer one turn of the wheel leads; a pinch sends small steps, a mouse large ones. */
export const wheelZoom = (pixels: number): number => Math.exp(-clamp(pixels, -60, 60) * 0.011);

export interface Tick {
	beat: number;
	/** Counted from 1; null: a beat within a bar. */
	bar: number | null;
	/** Its number is written. */
	named: boolean;
}

/** Least room for a bar's number, and between two lines, in pixels. */
const NUMBER = 38;
const LINE = 7;

/** Lines on the ruler and in the lanes: beats when there is room, bars, or every so many bars. */
export function ticks(v: TimeView, meter: Meter): Tick[] {
	const bar = beatsPerBar(meter);
	const beat = 4 / meter.unit;
	/** Bars between two of something that needs `room`: 1, 2, 4, 8 … */
	const every = (room: number) => {
		let n = 1;
		while (n * bar * v.scale < room) n *= 2;
		return n;
	};
	const [lines, numbers] = [every(LINE), every(NUMBER)];
	const inner = beat * v.scale >= LINE * 2;
	const out: Tick[] = [];
	const first = Math.max(0, Math.floor(v.left / bar / lines) * lines);
	const end = beatAt(v, v.width);
	for (let i = first; i * bar <= end; i += lines) {
		out.push({ beat: i * bar, bar: i + 1, named: i % numbers === 0 });
		if (!inner) continue;
		for (let b = 1; b < meter.beats; b++)
			out.push({ beat: i * bar + b * beat, bar: null, named: false });
	}
	return out;
}
