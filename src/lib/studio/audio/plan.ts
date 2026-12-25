// From the project to what sounds when: a flat list of sources with their places in frames, their
// fades and gains. The live player and the mixdown both work from it, so they can't disagree.
// Pure, and it holds copies only: the project may change afterwards.

import { needsStretch } from '../analysis/stretch';
import { sectionStarts, type Clip, type Fit, type Meter, type Project, type Take } from '../model';
import { instrumentTail } from './instruments';
import { dbToGain, frameOfBeat, RATE } from './sound';

/** The shortest fade where a sound is cut: 5 ms. */
export const CUT = 240;
/** The crossfade between two sounds that meet at a bar line: 10 ms. */
export const CROSS = 480;
/** Seconds a sound that isn't stretched is put right by at a time: never more than half of it off. */
const DRIFT = 0.01;
/** Places this close are one: beats and seconds are rounded to frames on their own. */
export const SAME = 2;

/**
 * power: the two sides of a crossfade keep the loudness of sounds that differ; linear: they add up
 * to the same samples when both sides are the same sound.
 */
export interface Fade {
	frames: number;
	shape: 'power' | 'linear';
}

interface Placed {
	trackId: string;
	clipId: string;
	takeId: string;
	/** Frames from the song's start. A fade of its own may begin before the clip does. */
	at: number;
	frames: number;
	/** The clip's gain, linear. */
	gain: number;
	/** Over the first and the last frames of it. */
	fadeIn: Fade | null;
	fadeOut: Fade | null;
}

/** A stretch of a stored sound. */
export interface SoundSource extends Placed {
	type: 'sound';
	assetId: string;
	/** Fit.rate: see SampleSource. */
	rate: number;
	/** Frame of the (stretched) sound heard at `at`. */
	offset: number;
	channels: 1 | 2;
}

export interface PlannedNote {
	/** Frames from the song's start. */
	at: number;
	/** How long it is held; it may ring on. */
	frames: number;
	pitch: number;
	velocity: number;
}

/** Notes for a built-in instrument. Its frames include what the last ones ring on for. */
export interface NoteSource extends Placed {
	type: 'notes';
	instrument: string;
	/** By `at`. */
	notes: PlannedNote[];
}

export type Source = SoundSource | NoteSource;

export interface Plan {
	tempo: number;
	meter: Meter;
	sources: Source[];
	/** The song's length: to the end of its last section or clip, whichever is later. */
	frames: number;
	/** Where the last sound has died away: `frames`, or a little later. */
	end: number;
	/** Sounds that clips point at and the project doesn't have. */
	missing: string[];
}

/** A clip's part of a sound before the fades are known. */
interface Cut {
	source: SoundSource;
	/** The clip's own edges, and what of the sound there is before the first. */
	start: number;
	end: number;
	before: number;
	fadesIn: boolean;
	fadesOut: boolean;
}

export function planProject(p: Project): Plan {
	const { tempo } = p;
	const starts = sectionStarts(p);
	const sectionStart = new Map(p.sections.map((s, i) => [s.id, starts[i]]));
	const assets = new Map(p.assets.map((a) => [a.id, { frames: a.frames, channels: a.channels }]));
	const missing = new Set<string>();
	const sources: Source[] = [];
	let frames = frameOfBeat(starts[starts.length - 1], tempo);

	for (const track of p.tracks) {
		const cuts: Cut[] = [];
		for (const clip of track.clips) {
			const base = clip.sectionId === null ? 0 : sectionStart.get(clip.sectionId);
			if (base === undefined) continue; // its section is gone
			const start = frameOfBeat(base + clip.start, tempo);
			const end = frameOfBeat(base + clip.start + clip.length, tempo);
			frames = Math.max(frames, end);
			const take = clip.takes.find((t) => t.id === clip.active);
			if (!take || end <= start || end <= 0) continue;
			const placed: Placed = {
				trackId: track.id,
				clipId: clip.id,
				takeId: take.id,
				at: start,
				frames: end - start,
				gain: dbToGain(clip.gain),
				fadeIn: null,
				fadeOut: null
			};
			if (take.assetId === null) {
				const notes = noteSource(placed, clip, take, tempo);
				if (notes) sources.push(notes);
				continue;
			}
			const asset = assets.get(take.assetId);
			if (!asset) {
				missing.add(take.assetId);
				continue;
			}
			const cut = soundCut(placed, clip, take, take.assetId, asset);
			if (cut) cuts.push(cut);
		}
		joinCuts(cuts);
		sources.push(...cuts.map((c) => c.source));
	}
	const end = sources.reduce((at, s) => Math.max(at, s.at + s.frames), frames);
	return { tempo, meter: { ...p.meter }, sources, frames, end, missing: [...missing] };
}

function soundCut(
	placed: Placed,
	clip: Clip,
	take: Take,
	assetId: string,
	asset: { frames: number; channels: 1 | 2 }
): Cut | null {
	const { rate, from } = placeInSound(take.fit, take.from);
	const length = Math.round(asset.frames / rate);
	const delta = Math.round(from * RATE) - placed.at;
	const start = Math.max(placed.at, 0, -delta);
	const end = Math.min(placed.at + placed.frames, length - delta);
	if (end <= start) return null;
	const fade = (seconds: number): Fade | null =>
		seconds > 0
			? { frames: Math.min(end - start, Math.max(CUT, Math.round(seconds * RATE))), shape: 'power' }
			: null;
	return {
		source: {
			type: 'sound',
			...placed,
			at: start,
			frames: end - start,
			assetId,
			rate,
			offset: start + delta,
			channels: asset.channels,
			fadeIn: fade(clip.fadeIn),
			fadeOut: fade(clip.fadeOut)
		},
		start,
		end,
		before: Math.min(start + delta, start),
		fadesIn: clip.fadeIn > 0,
		fadesOut: clip.fadeOut > 0
	};
}

/**
 * Where a clip begins in the sound that is read for it, in seconds, and the rate it is read at.
 *
 * A fit's rate that is too small a matter to stretch for still adds up over a song. Then the sound
 * is read as it is and put right by whole steps, each at a bar line where a clip begins. Which step
 * depends on the place in the sound alone: stems of one song take it together, whatever else is on
 * their tracks.
 */
export function placeInSound(fit: Fit | null, from: number): { rate: number; from: number } {
	if (!fit) return { rate: 1, from };
	// Beat 0 is `offset` seconds into the sound as stored, so offset / rate into the stretched one
	if (needsStretch(fit)) return { rate: fit.rate, from: fit.offset / fit.rate + from };
	const drift = from * (fit.rate - 1);
	return { rate: 1, from: fit.offset + from + Math.round(drift / DRIFT) * DRIFT };
}

/**
 * Fades where the person set none. They lie before the bar line: a sound is at full level when its
 * first beat comes, and the one before it doesn't let the next beat's attack through. Only a sound
 * with nothing before its first frame fades in after it.
 */
function joinCuts(cuts: Cut[]) {
	cuts.sort((a, b) => a.start - b.start);
	for (const b of cuts) {
		const near = cuts.filter((a) => a !== b && meets(a, b));
		const a = near.find((a) => continues(a, b)) ?? near[0];
		if (a && a.end !== b.start) moveStart(b, a.end);
		if (a && continues(a, b)) {
			b.source.offset = b.source.at + a.source.offset - a.source.at;
			if (a.source.gain === b.source.gain) continue; // one sound going on: nothing to hide
			const n = Math.min(CUT, a.end - a.start);
			a.source.fadeOut = { frames: n, shape: 'linear' };
			fadeBefore(b, n, 'linear');
		} else if (!b.fadesIn) {
			const n = Math.min(a && !a.fadesOut ? CROSS : CUT, b.before);
			if (n >= CUT) {
				fadeBefore(b, n, 'power');
				if (a && !a.fadesOut)
					a.source.fadeOut = { frames: Math.min(n, a.end - a.start), shape: 'power' };
			} else {
				b.source.fadeIn = { frames: Math.min(CUT, b.end - b.start), shape: 'power' };
			}
		}
	}
	for (const c of cuts) {
		const goesOn = cuts.some((b) => b !== c && b.start === c.end && continues(c, b));
		if (!c.fadesOut && !c.source.fadeOut && !goesOn)
			c.source.fadeOut = { frames: Math.min(CUT, c.end - c.start), shape: 'power' };
	}
}

/**
 * Whether b begins where a ends, or can be made to: a sound a frame shorter than its bars leaves a
 * hole of that size, which only a sound that has something before its start can fill.
 */
function meets(a: Cut, b: Cut): boolean {
	const by = b.start - a.end;
	return Math.abs(by) <= SAME && by <= b.before;
}

/** Whether b plays on where a stops, in the same sound, with no fade asked for between them. */
function continues(a: Cut, b: Cut): boolean {
	const [x, y] = [a.source, b.source];
	return (
		!a.fadesOut &&
		!b.fadesIn &&
		x.assetId === y.assetId &&
		x.rate === y.rate &&
		Math.abs(x.offset - x.at - (y.offset - y.at)) <= SAME
	);
}

function moveStart(c: Cut, start: number) {
	const by = start - c.start;
	c.source.at += by;
	c.source.offset += by;
	c.source.frames -= by;
	c.start = start;
	c.before += by;
}

function fadeBefore(c: Cut, frames: number, shape: Fade['shape']) {
	c.source.at -= frames;
	c.source.offset -= frames;
	c.source.frames += frames;
	c.source.fadeIn = { frames, shape };
}

function noteSource(placed: Placed, clip: Clip, take: Take, tempo: number): NoteSource | null {
	const end = placed.at + placed.frames;
	const instrument = take.origin.type === 'midi' ? take.origin.instrument : 'piano';
	const zero = placed.at - Math.round(take.from * RATE);
	const notes: PlannedNote[] = [];
	for (const n of take.notes) {
		const at = zero + frameOfBeat(n.start, tempo);
		// A note struck before the clip begins is not heard in it, as on any sequencer
		if (at < placed.at - SAME || at < 0 || at >= end) continue;
		const off = Math.min(end, zero + frameOfBeat(n.start + n.length, tempo));
		if (off <= at) continue;
		notes.push({ at, frames: off - at, pitch: n.pitch, velocity: n.velocity });
	}
	if (!notes.length) return null;
	notes.sort((a, b) => a.at - b.at || a.pitch - b.pitch);
	const fade = (seconds: number): Fade | null =>
		seconds > 0
			? { frames: Math.min(placed.frames, Math.round(seconds * RATE)), shape: 'power' }
			: null;
	const fadeOut = fade(clip.fadeOut);
	const at = Math.max(0, Math.min(placed.at, notes[0].at));
	return {
		type: 'notes',
		...placed,
		at,
		// a fade-out ends the clip; without one the last notes ring on
		frames: end - at + (fadeOut ? 0 : instrumentTail(instrument)),
		fadeIn: fade(clip.fadeIn),
		fadeOut,
		instrument,
		notes
	};
}

// ------------------------------------------------------------------------------------ mixer

export interface TrackMix {
	id: string;
	/** Linear, 0 when it is muted or another is soloed. */
	gain: number;
	/** -1..1 */
	pan: number;
}

export interface Mix {
	tracks: TrackMix[];
	master: number;
}

/**
 * The faders. A muted track is silent even when it is soloed. `only` names the tracks to hear
 * whatever mute and solo say (a stem of its own).
 */
export function mixOf(p: Pick<Project, 'tracks' | 'masterLevel'>, only?: readonly string[]): Mix {
	const soloed = p.tracks.some((t) => t.solo);
	return {
		tracks: p.tracks.map((t) => {
			const heard = only ? only.includes(t.id) : !t.mute && (!soloed || t.solo);
			return {
				id: t.id,
				gain: heard ? dbToGain(t.level) : 0,
				pan: Math.max(-1, Math.min(1, t.pan))
			};
		}),
		master: dbToGain(p.masterLevel)
	};
}
