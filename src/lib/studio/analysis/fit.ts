// Where a sound made on a known score has its beats (Fit, model.ts): the model sets off a little
// late and may play a little fast or slow, mostly steadily. Three things are weighed together for
// every offset and rate that could be: do things begin on the eighth notes, do the chords change
// where they are written, and is it what the model usually does.

import { secondsPerBeat, type ChordSpan, type Fit, type Meter, type Note } from '../model';
import { bassClass, chordClasses, nearestChord } from '../theory/chords';
import { CHROMA_RATE, chromaBetween, chromaOf, type Chroma } from './chroma';
import {
	astray,
	BAR,
	gridEvidence,
	gridTable,
	ramp,
	rateLobes,
	refine,
	STEPS,
	strayOf,
	stressOn
} from './grid';
import { ONSET_RATE, onsetCurve, onsetEvents, type OnsetEvent } from './onset';
import { monoAt, type Sound } from './resample';

/** What the sound was made on. */
export interface FitScore {
	/** Quarter notes a minute. */
	tempo: number;
	meter: Meter;
	/** The chords from beat 0 on, as the sections have them; '' and no chords at all are fine. */
	chords: readonly ChordSpan[];
	/** The written line, when there is one (from beat 0): makes voices and solos much surer. */
	notes?: readonly Note[];
}

export interface FitOptions {
	/** How far the rate is looked for, each side of 1. */
	reach?: number;
}

/** What the fit rests on, for tests and for whoever wonders. */
export interface FitDetail extends Fit {
	/** Things that begin in the sound. */
	events: number;
	/** How much better they lie on the grid than chance, per event; about 1 when all do. */
	onGrid: number;
	/** -1..1: how much the sound is like the chords (and notes) as written, where the fit has them. */
	harmony: number;
	/** How far stretches of 8 beats stray from the fit, in seconds (median). */
	stray: number;
	/** 0..1: how much of the sound keeps other time than the fit. */
	astray: number;
	/** 0..1, the share of the likelihood on this rate and on this eighth. */
	rateShare: number;
	shiftShare: number;
	/** The same for the eighth, by what is heard alone: low where only habit tells which it is. */
	heardShare: number;
}

/** Singers left alone were heard to be up to 4 % off the tempo, bands mostly none. */
const REACH = 0.06;
/** What takes usually do: 57 ms late, 83 ms either way (113 of them, docs/STUDIO.md). */
const USUAL_LATE = 0.06;
const USUAL_SPREAD = 0.08;
/** However unusual an offset, never more than this against it (log-likelihood). */
const OFFSET_LIMIT = 9;
/**
 * And against a sound that ends before its score does: next to as much, so that of a song made of
 * one loop, a turn of it missing, nobody claims to know which. Only as far as chords are heard at
 * all: for drums every bar would do as well.
 */
const SHORT_LIMIT = 8.8;
/** What a rate this far from 1 has against it. */
const USUAL_RATE = 0.007;
/** From this much on the grid, the events alone set the last milliseconds. */
const CLEAR = 0.5;
/** Under this confidence nothing that was measured is used. */
const GUESS = 0.15;
/** The most confidence there is in what only habit decides: to be shown, not used silently. */
const HABIT = 0.65;

/**
 * Where the beats are, and how sure that is: from 0.7 on it can be used without a word, from 0.35 on
 * it should be shown, and below that it is a guess the person had better check by hand.
 */
export function findFit(sound: Sound, score: FitScore, options: FitOptions = {}): Fit {
	const { offset, rate, confidence } = measureFit(sound, score, options);
	// Better the usual than a guess: a wrong rate does more harm than none
	if (confidence < GUESS) return { offset: USUAL_LATE, rate: 1, confidence };
	return { offset, rate, confidence };
}

export function measureFit(sound: Sound, score: FitScore, options: FitOptions = {}): FitDetail {
	const events = onsetEvents(onsetCurve(monoAt(sound, ONSET_RATE)));
	const chroma = chromaOf(monoAt(sound, CHROMA_RATE));
	const seconds = (sound.channels[0]?.length ?? 0) / sound.sampleRate;
	return fitEvents(events, chroma, seconds, score, options);
}

export function fitEvents(
	events: readonly OnsetEvent[],
	chroma: Chroma,
	seconds: number,
	score: FitScore,
	{ reach = REACH }: FitOptions = {}
): FitDetail {
	const eighth = secondsPerBeat(score.tempo) / 2;
	const none: FitDetail = {
		offset: 0,
		rate: 1,
		confidence: 0,
		events: events.length,
		onGrid: 0,
		harmony: 0,
		stray: Infinity,
		astray: 0,
		rateShare: 0,
		shiftShare: 0,
		heardShare: 0
	};
	if (events.length < 8) return none;
	const table = gridTable(eighth);
	const wanted = templates(score);
	/** Eighths there is something written for, as far as the sound could have them. */
	const written = wanted.filter((w) => w.some((x) => x !== 0)).length;
	/**
	 * From the first thing that begins to the last. Around it a chord is only smeared or ringing,
	 * and would speak against whatever is written there.
	 */
	const played: Played = {
		from: events[0].time - eighth / 4,
		to: Math.min(seconds, events[events.length - 1].time + eighth)
	};
	const whole = Math.max(1, Math.min(written, (played.to - played.from) / eighth));
	const end = lastTone(chroma);
	/** What speaks against an offset and a rate before anything is heard. */
	const unusual = (offset: number, rate: number) => {
		const late = 0.5 * ((offset - USUAL_LATE) / USUAL_SPREAD) ** 2;
		return Math.min(OFFSET_LIMIT, late) + Math.abs(rate - 1) / USUAL_RATE;
	};
	/** How much too short the sound is for its score, 0..1: a beat or so is common. */
	const short = (offset: number, rate: number) =>
		ramp((offset - end) / (2 * eighth * rate) + wanted.length / 2, 1, 3);
	interface Candidate {
		offset: number;
		rate: number;
		/** The log-likelihood by what is heard. */
		heard: number;
	}
	const all: Candidate[] = [];
	let alike = 0;
	for (const lobe of rateLobes(events, eighth, seconds, reach, table)) {
		const slot = eighth * lobe.rate;
		const heard = slots(chroma, lobe.offset, slot, played);
		const accents = accent(events, lobe.offset, slot);
		// Mostly beat 0 is near the start; a whole intro may be left out, or a count-in put before
		const early = Math.max(8, Math.floor(wanted.length / 2));
		const late = Math.min(64, Math.floor(heard.values.length / 2));
		for (let n = -early; n <= late; n++) {
			const offset = lobe.offset + n * slot;
			const mean = likeness(heard, wanted, n) / whole;
			alike = Math.max(alike, mean);
			all.push({
				offset,
				rate: lobe.rate,
				heard:
					lobe.grid +
					harmonyEvidence(mean, whole) +
					(n % 2 === 0 ? accents : -accents) +
					noteEvidence(events, score.notes, offset, slot)
			});
		}
	}
	const limit = SHORT_LIMIT * ramp(alike, 0.2, 0.5);
	for (const c of all) c.heard -= limit * short(c.offset, c.rate);
	const likely = (c: Candidate) => c.heard - unusual(c.offset, c.rate);
	const best = highest(all, likely);
	const share = (of: (c: Candidate) => number, test: (c: Candidate) => boolean) => {
		const top = all.reduce((most, c) => Math.max(most, of(c)), -Infinity);
		let same = 0;
		let sum = 0;
		for (const c of all) {
			const p = Math.exp(of(c) - top);
			sum += p;
			if (test(c)) same += p;
		}
		return same / sum;
	};
	const sameRate = (c: Candidate) => Math.abs(c.rate - best.rate) * seconds < eighth / 2;
	const sameShift = (c: Candidate) => Math.abs(c.offset - best.offset) < eighth / 4;
	const rateShare = share(likely, sameRate);
	const shiftShare = share(likely, sameShift);
	const heardShare = share((c) => c.heard - unusual(USUAL_LATE, c.rate), sameShift);

	// From here on everything has its say at once, in small steps around the best
	const likes = (offset: number, rate: number) =>
		likeness(slots(chroma, offset, eighth * rate, played), wanted, 0) / whole;
	const total = (offset: number, rate: number) =>
		gridEvidence(events, offset, eighth * rate, table) +
		harmonyEvidence(likes(offset, rate), whole) +
		noteEvidence(events, score.notes, offset, eighth * rate) -
		unusual(offset, rate);
	let { offset, rate } = best;
	const middle = seconds / 2;
	for (const wide of [1, 0.5, 0.25]) {
		// Turning about the middle of the sound, so that the two searches don't undo each other
		const turns = steps(wide * 0.006, 12).map((d) => ({
			offset: offset - d * middle,
			rate: rate + d
		}));
		({ offset, rate } = highest(turns, (c) => total(c.offset, c.rate)));
		const moves = steps((wide * eighth) / 5, 12).map((d) => ({ offset: offset + d, rate }));
		({ offset, rate } = highest(moves, (c) => total(c.offset, c.rate)));
	}
	const weight = events.reduce((s, e) => s + e.weight, 0);
	const onGrid = gridEvidence(events, offset, eighth * rate, table) / weight;
	if (onGrid > CLEAR) ({ offset, rate } = refine(events, offset, rate, eighth, seconds));
	const stray = strayOf(events, offset, eighth * rate, seconds);
	const harmony = likes(offset, rate);
	const out = outOfTime(events, chroma, wanted, offset, eighth * rate, played, harmony);
	return {
		offset,
		rate,
		confidence:
			sureness(
				onGrid,
				stray,
				out,
				written ? harmony : null,
				score.chords.some((c) => c.chord !== '')
			) *
			rateShare *
			shiftShare *
			(HABIT + (1 - HABIT) * heardShare) *
			// At the edge of what was looked for, the truth probably lies beyond it
			(1 - ramp(Math.abs(rate - 1), 0.75 * reach, reach)),
		events: events.length,
		onGrid,
		harmony,
		stray,
		astray: out,
		rateShare,
		shiftShare,
		heardShare
	};
}

/** Seconds into the sound where nothing is heard any more. */
function lastTone({ data, frames, rate }: Chroma): number {
	let last = frames * 12 - 1;
	while (last >= 0 && data[last] === 0) last--;
	return Math.floor(last / 12) / rate;
}

/** The part of the sound that keeps other time than the fit, by its events and its chords. */
function outOfTime(
	events: readonly OnsetEvent[],
	chroma: Chroma,
	wanted: readonly Float64Array[],
	offset: number,
	slot: number,
	played: Played,
	harmony: number
): number {
	const h = Math.min(0.8, Math.max(0, harmony));
	// What a slot that is alike adds to harmonyEvidence, halved: neighbours sound the same anyway
	const pull = h / (1 - h * h);
	const heard = Array.from({ length: STEPS }, (_, p) =>
		slots(chroma, offset + (p * slot) / STEPS, slot, played)
	);
	const first = Math.max(0, Math.floor((played.from - offset) / slot / BAR));
	const end = Math.floor((played.to - offset) / slot / BAR);
	// What rings or goes on after the last written beat may do so in its own time
	const last = wanted.length ? Math.min(end, Math.ceil(wanted.length / BAR) - 1) : end;
	return astray(events, offset, slot, { first, last }, (bar, step) => {
		if (pull === 0) return 0;
		const { values, first: from } = heard[((step % STEPS) + STEPS) % STEPS];
		const moved = Math.floor(step / STEPS) - from;
		let sum = 0;
		for (let j = bar * BAR; j < (bar + 1) * BAR; j++) {
			const [x, w] = [values[j + moved], wanted[j]];
			if (x && w) for (let c = 0; c < 12; c++) sum += x[c] * w[c];
		}
		return pull * sum;
	});
}

function steps(reach: number, each: number): number[] {
	return Array.from({ length: 2 * each + 1 }, (_, i) => ((i - each) / each) * reach);
}

function highest<T>(all: readonly T[], of: (x: T) => number): T {
	let best = all[0];
	let top = -Infinity;
	for (const x of all) {
		const v = of(x);
		if (v > top) [best, top] = [x, v];
	}
	return best;
}

/**
 * How far to trust a fit, 0..1, its rivals aside. The borders come from the probe's takes: with the
 * right tempo a band has 0.7 to 1.5 on the grid, with a wrong one never more than 0.32, and the
 * likeness stays under 0.5 where the chords aren't those written.
 */
function sureness(
	onGrid: number,
	stray: number,
	out: number,
	harmony: number | null,
	chords: boolean
): number {
	const steady = (1 - 0.5 * ramp(stray, 0.012, 0.035)) * (1 - 0.75 * ramp(out, 0.05, 0.25));
	const right = harmony === null ? 1 : 0.6 + 0.4 * ramp(harmony, 0.2, 0.5);
	const beat = ramp(onGrid, 0.32, 0.9) * steady * right;
	// Sung freely, with the chords where they should be: a fair guess, no more
	// (events that avoid the grid speak against it: the tempo is another one)
	if (harmony === null) return beat;
	const alike = chords ? ramp(harmony, 0.5, 0.8) : ramp(harmony, 0.45, 0.7);
	return Math.max(beat, 0.4 * alike * ramp(onGrid, -0.2, 0.05));
}

/** The part of a sound that is played, in seconds. */
interface Played {
	from: number;
	to: number;
}

interface Slots {
	/** One unit vector (its mean taken off) for each eighth note from `first` on. */
	values: Float64Array[];
	first: number;
}

/** The chroma of every eighth note that is played, counted from `offset`. */
function slots(chroma: Chroma, offset: number, slot: number, played: Played): Slots {
	const first = Math.ceil((played.from - offset) / slot - 0.5);
	const values: Float64Array[] = [];
	for (let j = first; offset + (j + 0.5) * slot < played.to; j++)
		values.push(unit(chromaBetween(chroma, offset + j * slot, offset + (j + 1) * slot)));
	return { values, first };
}

function unit(v: Float64Array): Float64Array {
	const mean = v.reduce((a, b) => a + b, 0) / v.length;
	const out = v.map((x) => x - mean);
	const size = Math.sqrt(out.reduce((a, b) => a + b * b, 0));
	return size < 1e-9 ? out.fill(0) : out.map((x) => x / size);
}

/** The pitch classes a chord name stands for, its bass among them; none for no chord. */
function classesOf(name: string): number[] {
	const found = nearestChord(name);
	return found ? [...new Set([...chordClasses(found.chord), bassClass(found.chord)])] : [];
}

/** What each eighth note of the score should sound like; all zeros where nothing is written. */
function templates(score: FitScore): Float64Array[] {
	const total = Math.max(
		score.chords.reduce((s, c) => s + c.beats, 0),
		...(score.notes ?? []).map((n) => n.start + n.length)
	);
	const out = Array.from({ length: Math.ceil(total * 2) }, () => new Float64Array(12));
	const add = (from: number, to: number, classes: readonly number[], weight: number) => {
		for (let j = Math.max(0, Math.floor(from * 2)); j < Math.min(out.length, to * 2); j++) {
			const share = Math.min(to * 2, j + 1) - Math.max(from * 2, j);
			if (share > 0) for (const c of classes) out[j][c] += weight * share;
		}
	};
	let at = 0;
	for (const c of score.chords) {
		add(at, at + c.beats, classesOf(c.chord), 1);
		at += c.beats;
	}
	for (const n of score.notes ?? [])
		add(n.start, n.start + n.length, [((n.pitch % 12) + 12) % 12], 2);
	return out.map(unit);
}

/** How much the sound is like the chords when its slot `n` is the score's first eighth: a sum. */
function likeness(heard: Slots, wanted: readonly Float64Array[], n: number): number {
	let sum = 0;
	for (let j = 0; j < heard.values.length; j++) {
		const w = wanted[heard.first + j - n];
		if (!w) continue;
		const h = heard.values[j];
		for (let c = 0; c < 12; c++) sum += h[c] * w[c];
	}
	return sum;
}

/** A likeness (its mean over `count` eighths) as evidence: next to none for drums, a lot for chords. */
function harmonyEvidence(mean: number, count: number): number {
	return -count * Math.log(1 - Math.min(0.95, Math.max(0, mean)) ** 2);
}

/** Beats are stressed more often than what lies between them (in 67 of 68 clear takes): a hint. */
function accent(events: readonly OnsetEvent[], offset: number, slot: number): number {
	return Math.max(-1.5, Math.min(1.5, 5 * stressOn(events, offset, slot)));
}

/** Whether something begins where the written line has its notes. */
function noteEvidence(
	events: readonly OnsetEvent[],
	notes: readonly Note[] | undefined,
	offset: number,
	slot: number
): number {
	if (!notes?.length) return 0;
	let sum = 0;
	let i = 0;
	for (const n of notes) {
		const at = offset + n.start * 2 * slot;
		while (i > 0 && events[i - 1].time > at - 0.08) i--;
		while (i < events.length && events[i].time < at - 0.08) i++;
		let near = 0;
		for (let k = i; k < events.length && events[k].time < at + 0.08; k++)
			near = Math.max(
				near,
				events[k].weight * Math.exp(-0.5 * ((events[k].time - at) / 0.03) ** 2)
			);
		sum += Math.log(0.5 + near);
	}
	return Math.max(-20, sum);
}
