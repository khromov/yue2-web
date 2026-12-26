// A recording of one voice or one instrument, one note at a time, to notes. The pitch comes from a
// PitchFinder (pitch.ts); here the track is cut into notes: a vibrato is one note, a slide belongs
// to the note it leads to, a breath is a gap, and a tone struck or sung again is a new one.

import { ONSET_RATE, onsetCurve, onsetEvents, type OnsetEvent } from './onset';
import { PITCH_RATE, type PitchFinder, type PitchRange, type PitchTrack } from './pitch';
import { monoAt, type Sound } from './resample';

/** A note as it was heard, before any grid (quantise.ts puts it on one). */
export interface HeardNote {
	/** Seconds into the recording. */
	start: number;
	end: number;
	/** The nearest MIDI note number, by the tuning of the recording. */
	pitch: number;
	/** How far above that it was, -50..50. */
	cents: number;
	/** 0..1, by loudness within the recording: 0.8 is as loud as its loud notes usually are. */
	velocity: number;
	/** 0..1 */
	confidence: number;
}

export interface Hearing {
	notes: HeardNote[];
	/** How far the recording is from A = 440 Hz, in cents, -50..50. Taken off the notes' cents. */
	tuning: number;
	/** The pitch as measured, to draw behind the notes. */
	track: PitchTrack;
}

export interface HearOptions {
	/** 'low' for basses. */
	range?: PitchRange;
	/** Shorter notes than this many seconds are left out. */
	shortest?: number;
	onProgress?: (fraction: number) => void;
}

export async function hearNotes(
	sound: Sound,
	find: PitchFinder,
	{ range = 'normal', shortest, onProgress }: HearOptions = {}
): Promise<Hearing> {
	const track = await find(monoAt(sound, PITCH_RATE), range, (f) => onProgress?.(0.9 * f));
	const events = onsetEvents(onsetCurve(monoAt(sound, ONSET_RATE)), 0.1);
	const hearing = { track, ...segment(track, events, shortest) };
	onProgress?.(1);
	return hearing;
}

/** Candidates for a note's pitch lie this many semitones apart. */
const STEP = 0.2;
/** What a wrong pitch costs a frame of 16 ms: a semitone each semitone, up to this. */
const WORST = 2;
/** What it takes to begin a note, in such frames a semitone off: 96 ms. */
const START = 6;
/** What a clear attack takes off that: with nothing else to say for it, a tone is cut there. */
const ATTACK = 12;
/** What part of a clear attack it is worth that two notes in quick turn change over there. */
const TURN = 0.6;
/** And that the pitch goes from one level straight to another: a note joined to the one before. */
const STEP_UP = 0.3;
const SHORTEST = 0.06;

/**
 * The cut into notes and gaps that costs least, over the whole recording at once. A note costs
 * START, each frame in it what its pitch is off and what speaks against there being a pitch at
 * all; a gap costs nothing. (That a least cost finds notes well is SwiftF0's idea, in its Python
 * package's segment_notes, MIT; attacks, slides and velocities are done differently here.)
 */
export function segment(
	track: PitchTrack,
	events: readonly OnsetEvent[],
	shortest = SHORTEST
): { notes: HeardNote[]; tuning: number } {
	const { confidence, rate } = track;
	const { pitch, steady, turns } = settle(track);
	const frames = pitch.length;
	const sung = [...pitch.keys()].filter((f) => confidence[f] >= 0.5);
	if (!sung.length) return { notes: [], tuning: 0 };
	const lowest = Math.floor(sung.reduce((a, f) => Math.min(a, pitch[f]), Infinity)) - 1;
	const highest = Math.ceil(sung.reduce((a, f) => Math.max(a, pitch[f]), -Infinity)) + 1;
	const count = Math.round((highest - lowest) / STEP) + 1;
	/** Costs were set for frames of 16 ms. */
	const frame = 62.5 / rate;
	const attacks = attackStrength(track, events);
	const near = Math.round(0.025 * rate);
	addWhereNone(attacks, turns, TURN, near);
	addWhereNone(attacks, levelChanges(track), STEP_UP, near);

	// best: the least cost of everything before frame f; open[p]: with a note of pitch p sounding
	let best = 0;
	const open = new Float64Array(count).fill(Infinity);
	const began = new Int32Array(count);
	const back = new Int32Array(frames + 1);
	const chosen = new Int32Array(frames + 1).fill(-1);
	for (let f = 0; f < frames; f++) {
		const sure = Math.min(0.98, Math.max(0.02, confidence[f]));
		const silent = -Math.log(sure / (1 - sure)) * frame;
		const start = best + START - ATTACK * attacks[f];
		let least = Infinity;
		let at = 0;
		for (let p = 0; p < count; p++) {
			if (start < open[p]) {
				open[p] = start;
				began[p] = f;
			}
			const off = Math.min(WORST, Math.abs(pitch[f] - lowest - p * STEP));
			open[p] += silent + confidence[f] * steady[f] * off * frame;
			if (open[p] < least) {
				least = open[p];
				at = p;
			}
		}
		if (least < best) {
			best = least;
			back[f + 1] = began[at];
			chosen[f + 1] = at;
		} else back[f + 1] = f;
	}
	const spans: { from: number; to: number }[] = [];
	for (let f = frames; f > 0; f = back[f]) if (chosen[f] >= 0) spans.push({ from: back[f], to: f });
	spans.reverse();
	return describe({ ...track, pitch }, spans, events, shortest);
}

/** How clearly something is struck or sung anew at each frame, 0..1. */
function attackStrength(track: PitchTrack, events: readonly OnsetEvent[]): Float32Array {
	const { loudness, rate } = track;
	const out = new Float32Array(loudness.length);
	const near = Math.max(1, Math.round(0.08 * rate));
	for (const e of events) {
		const f = Math.round(e.time * rate);
		if (f < 1 || f >= out.length) continue;
		let before = Infinity;
		let after = -Infinity;
		for (let i = Math.max(0, f - near); i <= f; i++) before = Math.min(before, loudness[i]);
		for (let i = f; i <= Math.min(out.length - 1, f + near); i++)
			after = Math.max(after, loudness[i]);
		// Best when the tone swells again as well: a vowel changing colour is no new note
		const swell = Math.min(1, Math.max(0, (after - before - 0.75) / 4));
		out[f] = Math.max(out[f], Math.min(1, 1.5 * e.weight) * (0.3 + 0.7 * swell));
	}
	return out;
}

/** Marks frames as attacks, but for those with one as clear `near` them: that is the same one. */
function addWhereNone(
	attacks: Float32Array,
	frames: readonly number[],
	strength: number,
	near: number
) {
	for (const f of frames)
		if (attacks.subarray(Math.max(0, f - near), f + near + 1).every((a) => a < strength))
			attacks[f] = strength;
}

/**
 * The frames where the pitch rests on one level for 80 ms before and on another after: nothing else
 * may tell a semitone played legato from the note around it. Not where it leaps by more than a
 * third: that is the pitch finder losing its way as often as a note.
 */
function levelChanges({ pitch, confidence, rate }: PitchTrack): number[] {
	const width = Math.max(2, Math.round(0.08 * rate));
	/** The mean of `width` frames; null where they don't hold one pitch. */
	const level = (from: number) => {
		let [lowest, highest, sum] = [Infinity, -Infinity, 0];
		for (let f = from; f < from + width; f++) {
			if (confidence[f] < 0.5) return null;
			lowest = Math.min(lowest, pitch[f]);
			highest = Math.max(highest, pitch[f]);
			sum += pitch[f];
		}
		return highest - lowest < 0.35 ? sum / width : null;
	};
	const found: number[] = [];
	for (let f = width + 1; f + width <= pitch.length; f++) {
		// The frame between the two may be on its way
		const [before, after] = [level(f - 1 - width), level(f)];
		if (before === null || after === null) continue;
		const step = Math.abs(after - before);
		if (step > 0.7 && step < 5) found.push(f);
	}
	return found;
}

/** Half a swing of a vibrato, in seconds: 4.3 to 9 of them a second. */
const SWING = [0.055, 0.115];
/** As far as a vibrato goes each side, in semitones. */
const WIDEST = 2.6;
/** Less than this each side can't be two notes in turn, which are a semitone apart at least. */
const NARROW = 0.4;
/**
 * How full a half swing is, its root mean square by its height: a vibrato is a sine (0.71; those of
 * the probe's voices and guitars 0.61 to 0.78), two notes in turn stay on each (0.83 to 0.98).
 */
const FULL = 0.81;

/**
 * The pitch with every vibrato replaced by what it swings around, how far each frame holds its
 * pitch, 0..1 (little in a slide), and the frames where two notes in quick turn change over.
 */
function settle(track: PitchTrack): {
	pitch: Float32Array;
	steady: Float32Array;
	turns: number[];
} {
	const { confidence, rate } = track;
	const pitch = track.pitch.slice();
	const frames = pitch.length;
	const sure = (f: number) => f >= 0 && f < frames && confidence[f] >= 0.5;
	const steady = pitch.map((_, f) => {
		// Semitones a second
		const slope =
			sure(f - 1) && sure(f) && sure(f + 1)
				? (Math.abs(track.pitch[f + 1] - track.pitch[f - 1]) * rate) / 2
				: 0;
		return 1 / (1 + (slope / 30) ** 2);
	});
	const turns: number[] = [];
	for (const swing of swings(track)) {
		// As fast as a vibrato, but resting on two pitches as none does
		if (swing.height >= NARROW && swing.fullness > FULL) {
			turns.push(...swing.crossings);
			continue;
		}
		const { from, to, cycle } = swing;
		const half = Math.max(1, Math.round(cycle / 2));
		for (let f = from; f < to; f++) {
			let [lo, hi] = [f - half, f + half];
			// A whole cycle even at the ends, or it leans to one side
			if (lo < from) [lo, hi] = [from, Math.min(to - 1, from + 2 * half)];
			else if (hi >= to) [lo, hi] = [Math.max(from, to - 1 - 2 * half), to - 1];
			let sum = 0;
			for (let i = lo; i <= hi; i++) sum += track.pitch[i];
			pitch[f] = sum / (hi - lo + 1);
			steady[f] = 1;
		}
	}
	return { pitch, steady, turns };
}

/** A stretch that goes evenly up and down around one pitch, in frames. */
interface Swing {
	from: number;
	to: number;
	cycle: number;
	/** The first frame of each half swing. */
	crossings: number[];
	/** How far it goes each side, in semitones. */
	height: number;
	/** The root mean square of a half swing by its height. */
	fullness: number;
}

/** Stretches that swing evenly around something, three half swings or more. */
function swings(track: PitchTrack): Swing[] {
	const { pitch, confidence, rate } = track;
	const found: Swing[] = [];
	const reach = Math.round(0.09 * rate);
	for (let start = 0, end = 0; start < pitch.length; start = end + 1) {
		for (end = start; end < pitch.length && confidence[end] >= 0.5;) end++;
		if (end - start < 4 * reach) continue;
		const off = (f: number) => {
			const lo = Math.max(start, f - reach);
			const hi = Math.min(end - 1, f + reach);
			let sum = 0;
			for (let i = lo; i <= hi; i++) sum += pitch[i];
			return pitch[f] - sum / (hi - lo + 1);
		};
		// Where it crosses its own average, and how far it goes between two crossings
		let chain: number[] = [];
		let halves: { height: number; fullness: number }[] = [];
		let last = start;
		let around = pitch[start];
		let far = 0;
		let squares = 0;
		const close = () => {
			if (chain.length >= 4) {
				const [first, final] = [chain[0], chain[chain.length - 1]];
				const cycle = (2 * (final - first)) / (chain.length - 1);
				found.push({
					from: Math.max(start, Math.round(first - cycle / 4)),
					to: Math.min(end, Math.round(final + cycle / 4)),
					cycle,
					crossings: chain,
					height: halves.reduce((s, h) => s + h.height, 0) / halves.length,
					fullness: halves.reduce((s, h) => s + h.fullness, 0) / halves.length
				});
			}
			chain = [];
			halves = [];
		};
		for (let f = start + 1; f < end; f++) {
			far = Math.max(far, Math.abs(off(f - 1)));
			squares += off(f - 1) ** 2;
			if (off(f) > 0 === off(f - 1) > 0) continue;
			const seconds = (f - last) / rate;
			const crossed = (pitch[f - 1] + pitch[f]) / 2;
			// Around one pitch: a scale run up crosses its average as often, higher each time
			const level = Math.abs(crossed - around) < 0.6 * far;
			const even = seconds >= SWING[0] && seconds <= SWING[1] && far > 0.12 && far < WIDEST;
			if (!even || !level) close();
			else if (chain.length)
				halves.push({ height: far, fullness: Math.sqrt(squares / (f - last)) / far });
			chain.push(f);
			last = f;
			around = crossed;
			far = 0;
			squares = 0;
		}
		close();
	}
	return found;
}

function median(values: readonly number[]): number {
	const v = values.toSorted((a, b) => a - b);
	return v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

function describe(
	track: PitchTrack,
	spans: { from: number; to: number }[],
	events: readonly OnsetEvent[],
	shortest: number
): { notes: HeardNote[]; tuning: number } {
	const { pitch, confidence, loudness, rate } = track;
	const found = spans
		.filter((s) => (s.to - s.from) / rate >= shortest)
		.map(({ from, to }) => {
			// Its middle says what it is: the ends slide
			const trim = Math.floor((to - from) / 5);
			const middle: number[] = [];
			let sure = 0;
			let loud = -Infinity;
			for (let f = from; f < to; f++) {
				sure += confidence[f] / (to - from);
				loud = Math.max(loud, loudness[f]);
				if (f >= from + trim && f < to - trim) middle.push(pitch[f]);
			}
			return { from, to, exact: median(middle), sure, loud };
		});
	// The tuning all notes share, long ones counting more
	let re = 0;
	let im = 0;
	for (const n of found) {
		const weight = n.to - n.from;
		re += weight * Math.cos(2 * Math.PI * n.exact);
		im += weight * Math.sin(2 * Math.PI * n.exact);
	}
	const total = found.reduce((s, n) => s + n.to - n.from, 0);
	// Only when they agree: somebody drifting has no tuning
	const agree = Math.hypot(re, im) > 0.5 * total;
	const tuning = agree ? Math.atan2(im, re) / (2 * Math.PI) : 0;
	const levels = found.map((n) => n.loud).sort((a, b) => a - b);
	const usual = levels[Math.floor(levels.length * 0.75)];
	const notes = found.map((n) => {
		const exact = n.exact - tuning;
		const near = Math.round(exact);
		const start = Math.max(0, (n.from - 0.5) / rate);
		const end = (n.to - 0.5) / rate;
		return {
			start: attackNear(events, start, end),
			end,
			pitch: near,
			cents: Math.round(100 * (exact - near)) || 0,
			// 40 dB softer than the loud ones is next to nothing
			velocity: Math.min(1, Math.max(0.05, 0.8 + (n.loud - usual) / 50)),
			confidence: Math.min(1, n.sure)
		};
	});
	return { notes, tuning: Math.round(100 * tuning) || 0 };
}

/** The clearest attack close to a start, which is only as exact as a frame; else the start. */
function attackNear(events: readonly OnsetEvent[], start: number, end: number): number {
	let best = 0.3;
	let at = start;
	for (const e of events) {
		if (Math.abs(e.time - start) > 0.04 || e.time > end - 0.04 || e.weight <= best) continue;
		best = e.weight;
		at = e.time;
	}
	return at;
}
