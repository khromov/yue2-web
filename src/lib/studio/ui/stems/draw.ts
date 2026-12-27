// The pictures of the lanes, on a canvas as wide as the window: clips with the outline of what they
// play, or its notes, over the lines of the bars. Only what shows is drawn, so a lane costs the same
// in a song of five minutes as in one of thirty seconds.

import { peakColumns, type Peaks } from '../../audio/peaks';
import { secondsPerBeat, type Clip, type Note, type Take } from '../../model';
import { waveGain } from '../kit/wave';
import { pitchEnds } from '../song/outline';
import type { Tick } from './time-view';

export interface LaneColours {
	/** Of the stem: its lines, the ground of its clips, and that of a chosen one. */
	stem: string;
	fill: string;
	lit: string;
	text: string;
	/** Of bars, and of where a section begins. */
	bar: string;
	section: string;
	/** Of what is chosen. */
	signal: string;
}

/** The colours an element inside [data-stem] has. */
export function laneColours(el: Element): LaneColours {
	const style = getComputedStyle(el);
	const of = (name: string) => style.getPropertyValue(name).trim();
	return {
		stem: of('--stem'),
		fill: of('--stem-fill'),
		lit: of('--stem-fill-2'),
		text: of('--stem-text'),
		bar: '#17171b',
		section: of('--line-2'),
		signal: of('--signal')
	};
}

export interface NoteBox {
	/** 0..1 of the clip's length and of the height, from the top. */
	x: number;
	width: number;
	y: number;
}

export interface ClipPicture {
	/** Pixels from the left edge of the canvas; the clip may begin before it and end after it. */
	x: number;
	width: number;
	/** null: nothing to draw yet, or nothing at all. */
	peaks: Peaks | null;
	/** Frames of the sound at the clip's two ends. */
	from: number;
	to: number;
	/** Linear. */
	gain: number;
	notes: readonly NoteBox[] | null;
	/** Pixels. */
	fadeIn: number;
	fadeOut: number;
	lit: boolean;
	/** No take plays: an outline is all there is. */
	silent: boolean;
	/** Another take is what plays: a quieter picture. */
	dim: boolean;
	/** Its section has changed since: slanting lines behind the picture, which stays readable. */
	stale?: boolean;
	/** Pixels from the lane's top, and how high: where several lie on the same bars. All of it. */
	y?: number;
	height?: number;
}

export interface Area {
	width: number;
	height: number;
	dpr: number;
	/** The outline is drawn from here to the bottom: over it are the clip's keys. */
	top: number;
}

/** Between a clip and the lines of its lane. */
const INSET = 3;
const RADIUS = 6;

export function drawLane(
	ctx: CanvasRenderingContext2D,
	area: Area,
	lines: readonly (Tick & { x: number; section: boolean })[],
	clips: readonly ClipPicture[],
	colours: LaneColours,
	/** The sections that are selected: a lighter ground through all lanes; `all`: the whole band in them. */
	here: { x: number; width: number; all: boolean } | null = null
) {
	const { width, height, dpr } = area;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, width, height);
	if (here) {
		ctx.fillStyle = here.all ? 'rgba(255, 255, 255, 0.075)' : 'rgba(255, 255, 255, 0.035)';
		ctx.fillRect(here.x, 0, here.width, height);
	}
	for (const { x, bar, section } of lines) {
		if (bar === null) continue;
		ctx.fillStyle = section ? colours.section : colours.bar;
		ctx.fillRect(Math.round(x * dpr) / dpr, 0, 1 / dpr, height);
	}
	for (const clip of clips) drawClip(ctx, area, clip, colours);
	if (!here?.all) return;
	ctx.fillStyle = colours.signal;
	// not to be taken for the playhead
	ctx.globalAlpha = 0.5;
	for (const x of [here.x, here.x + here.width])
		ctx.fillRect(Math.round(x * dpr - 0.5) / dpr, 0, 1, height);
	ctx.globalAlpha = 1;
}

function drawClip(
	ctx: CanvasRenderingContext2D,
	area: Area,
	clip: ClipPicture,
	colours: LaneColours
) {
	const { y = 0, height = area.height } = clip;
	// a hair between two clips that touch
	const [left, right] = [clip.x + 0.5, clip.x + clip.width - 0.5];
	if (right <= 0 || left >= area.width || right <= left) return;
	const h = height - 2 * INSET;
	// far outside the canvas nothing has to be exact, and large numbers lose their fractions
	const [a, b] = [Math.max(left, -20), Math.min(right, area.width + 20)];
	ctx.beginPath();
	ctx.roundRect(a, y + INSET, b - a, h, Math.min(RADIUS, (b - a) / 2));
	if (clip.silent) {
		ctx.strokeStyle = colours.section;
		ctx.lineWidth = 1;
		ctx.setLineDash([4, 3]);
		ctx.stroke();
		ctx.setLineDash([]);
		return;
	}
	ctx.fillStyle = clip.lit ? colours.lit : colours.fill;
	ctx.fill();
	if (clip.stale) drawStale(ctx, clip.x, a, b, y + INSET, h);
	// no clipping to the round corners: it would cost more than all the rest, and what is drawn from
	// here on stays away from them
	ctx.fillStyle = colours.stem;
	ctx.globalAlpha = clip.dim ? 0.55 : clip.stale ? 0.7 : 1;
	const top = y + INSET + area.top;
	const room = h - area.top - 3;
	if (clip.notes) drawNotes(ctx, clip, top, room);
	else drawWave(ctx, area, clip, top, room);
	ctx.globalAlpha = 1;
	drawFades(ctx, area, clip, colours);
}

/** From one slanting line to the next, in pixels. */
const SLANT = 8;

/** Slanting lines on the ground of a clip that is out of date; they go along with it. */
function drawStale(
	ctx: CanvasRenderingContext2D,
	x: number,
	left: number,
	right: number,
	top: number,
	height: number
) {
	ctx.strokeStyle = 'rgba(9, 9, 11, 0.5)';
	ctx.lineWidth = 2;
	ctx.beginPath();
	const first = x + Math.floor((left - height - x) / SLANT) * SLANT;
	for (let foot = first; foot < right; foot += SLANT) {
		// a line up to the right, as long as it is on the clip; not into a round corner
		const from = Math.max(foot, left + 2);
		const to = Math.min(foot + height, right - 2);
		if (to - from < RADIUS) continue;
		ctx.moveTo(from, top + height - (from - foot));
		ctx.lineTo(to, top + height - (to - foot));
	}
	ctx.stroke();
}

/**
 * In the screen's own pixels: a column belongs to its place in the sound, or the outline would shimmer
 * when it is scrolled. A rectangle for each is less work for the browser than one shape of them all.
 */
function drawWave(
	ctx: CanvasRenderingContext2D,
	{ width, dpr }: Area,
	clip: ClipPicture,
	top: number,
	room: number
) {
	const start = Math.round(clip.x * dpr);
	const all = Math.max(1, Math.round(clip.width * dpr));
	const first = Math.max(0, -start);
	const last = Math.min(all, Math.ceil(width * dpr) - start);
	const count = last - first;
	if (count <= 0 || room < 4) return;
	const middle = (top + room / 2) * dpr;
	if (!clip.peaks) {
		ctx.globalAlpha *= 0.4;
		ctx.fillRect(clip.x, top + room / 2, clip.width, 1 / dpr);
		return;
	}
	const step = (clip.to - clip.from) / all;
	const columns = peakColumns(clip.peaks, clip.from + first * step, clip.from + last * step, count);
	const most = (room / 2) * dpr;
	const half = most * clip.gain;
	const [fadeIn, fadeOut] = [clip.fadeIn * dpr, clip.fadeOut * dpr];
	const level = (k: number) => {
		const [into, left] = [first + k, all - first - k];
		return (into < fadeIn ? into / fadeIn : 1) * (left < fadeOut ? left / fadeOut : 1);
	};
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	const x0 = start + first;
	for (let k = 0; k < count; k++) {
		const scale = half * level(k);
		// over a pixel high also where it is quiet: a line, to be told from nothing
		const up = Math.max(0.6, Math.min(most, columns[2 * k + 1] * scale));
		const down = Math.max(0.6, Math.min(most, -columns[2 * k] * scale));
		ctx.fillRect(x0 + k, middle - up, 1, up + down);
	}
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawNotes(ctx: CanvasRenderingContext2D, clip: ClipPicture, top: number, room: number) {
	const size = Math.max(2, Math.min(5, room / 9));
	for (const n of clip.notes!)
		ctx.fillRect(
			clip.x + n.x * clip.width,
			top + n.y * (room - size),
			Math.max(1.5, n.width * clip.width - 0.75),
			size
		);
}

/** What a fade takes away is dark, with its slope as a line. */
function drawFades(
	ctx: CanvasRenderingContext2D,
	area: Area,
	clip: ClipPicture,
	colours: LaneColours
) {
	const { y = 0, height = area.height } = clip;
	const [top, bottom] = [y + INSET + area.top, y + height - INSET];
	const right = clip.x + clip.width;
	for (const [edge, end, length] of [
		[clip.x, clip.x + clip.fadeIn, clip.fadeIn],
		[right, right - clip.fadeOut, clip.fadeOut]
	]) {
		if (length < 1) continue;
		ctx.fillStyle = 'rgba(9, 9, 11, 0.5)';
		ctx.beginPath();
		ctx.moveTo(edge, bottom);
		ctx.lineTo(edge, top);
		ctx.lineTo(end, top);
		ctx.fill();
		ctx.strokeStyle = colours.text;
		ctx.lineWidth = 1;
		ctx.beginPath();
		// not into the round corner
		ctx.moveTo(edge + (end - edge) * 0.04, bottom - (bottom - top) * 0.04);
		ctx.lineTo(end, top);
		ctx.stroke();
	}
}

// ------------------------------------------------------------------------------------ what to draw

/** A take's notes in its clip: high ones at the top, a narrow range not spread over all of it. */
export function noteBoxes(
	notes: readonly Note[],
	clip: Pick<Clip, 'length'>,
	take: Pick<Take, 'from'>,
	tempo: number
): NoteBox[] {
	const zero = take.from / secondsPerBeat(tempo);
	const shown = notes
		.map((n) => ({ ...n, start: n.start - zero }))
		.filter((n) => n.start < clip.length && n.start + n.length > 0);
	const { low, high } = pitchEnds(shown);
	const range = Math.max(12, high - low);
	const bottom = (low + high - range) / 2;
	return shown.map((n) => {
		const from = Math.max(0, n.start);
		const to = Math.min(clip.length, n.start + n.length);
		return {
			x: from / clip.length,
			width: (to - from) / clip.length,
			y: 1 - (n.pitch - bottom) / range
		};
	});
}

/** A quiet sound is drawn larger, up to so many times: beyond that it is meant to look quiet. */
const MOST_LIFT = 6;
const loudest = new WeakMap<Peaks, number>();

function peakOf(peaks: Peaks): number {
	const known = loudest.get(peaks);
	if (known !== undefined) return known;
	const found = peaks.levels.at(-1)!.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
	loudest.set(peaks, found);
	return found;
}

/**
 * How much larger the outlines of a track are drawn than they are, all by the same: what the model
 * makes is as loud as it comes, and a lane of flat lines says nothing.
 */
export function liftOf(sounds: readonly (Peaks | null)[]): number {
	const most = sounds.reduce((m, s) => (s ? Math.max(m, peakOf(s)) : m), 0);
	return most > 0 ? Math.min(MOST_LIFT, Math.max(1, 0.95 / most)) : 1;
}

/** The gain a clip's outline is drawn with. */
export const pictureGain = (clip: Pick<Clip, 'gain'>) => waveGain(clip.gain);
