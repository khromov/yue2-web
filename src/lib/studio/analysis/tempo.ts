// The tempo of a sound nobody knows the score of, and where its beats lie. For steady music: what
// speeds up and slows down gets a low confidence, as does what has no beat at all.

import {
	astray,
	BAR,
	gridEvidence,
	gridTable,
	ramp,
	rateLobes,
	refine,
	strayOf,
	stressOn
} from './grid';
import { ONSET_RATE, onsetCurve, onsetEvents, type OnsetCurve, type OnsetEvent } from './onset';
import { monoAt, type Sound } from './resample';

export interface TempoEstimate {
	/** Quarter notes a minute, with decimals: round it for a project. */
	tempo: number;
	/** Seconds into the sound of the first beat that is heard, or would be, from its start on. */
	firstBeat: number;
	/** 0..1, less when another tempo is nearly as likely, or the first beat might be an off-beat. */
	confidence: number;
	/**
	 * Half and double the tempo, where that is one: the same music counted another way, and the
	 * most common mistake. Offer them.
	 */
	others: number[];
}

export const SLOWEST = 60;
export const FASTEST = 200;
/** A song at the very end of the range is measured on either side of it. */
const inRange = (tempo: number) => tempo > SLOWEST - 0.5 && tempo < FASTEST + 0.5;

export function findTempo(sound: Sound): TempoEstimate {
	const seconds = (sound.channels[0]?.length ?? 0) / sound.sampleRate;
	const curve = onsetCurve(monoAt(sound, ONSET_RATE));
	return tempoOf(onsetEvents(curve), seconds, beginning(curve));
}

/** Where a sound sets in, in seconds. No onset says so where that is its very first sample. */
function beginning({ level, rate }: OnsetCurve): number {
	const loudest = level.reduce((a, b) => Math.max(a, b), 0);
	return Math.max(0, level.findIndex((v) => v > 0.05 * loudest) / rate);
}

/** The parts of the sound the tempo is first looked for in, one by one: it may wander between. */
const PART = 12;
/** Most music is felt at about this many beats a minute, give or take a third. */
const USUAL = 112;
/** And with about this many clear beginnings in a beat. */
const FILLED = 1.7;

function tempoOf(events: readonly OnsetEvent[], seconds: number, begins: number): TempoEstimate {
	const none = { tempo: 120, firstBeat: 0, confidence: 0, others: [] };
	if (events.length < 8) return none;
	const parts: OnsetEvent[][] = [];
	for (let from = 0; from === 0 || from + PART * 0.75 < seconds; from += PART / 2) {
		const part = events.filter((e) => e.time >= from && e.time < from + PART);
		if (part.length >= 6) parts.push(part);
	}
	if (!parts.length) return none;

	const span = events[events.length - 1].time - events[0].time;
	const perSecond = events.reduce((s, e) => s + e.weight, 0) / Math.max(1, span);
	const heard = new Map<number, number>();
	for (let t = SLOWEST; t <= FASTEST; t += 0.5) heard.set(t, pulse(parts, perSecond, t));
	const top = [...heard.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
	const eighth = 30 / top;
	const [lobe] = rateLobes(events, eighth, seconds, 0.02, gridTable(eighth));
	const fine = refine(events, lobe.offset, lobe.rate, eighth, seconds);
	const slot = eighth * fine.rate;
	const weight = events.reduce((s, e) => s + e.weight, 0);
	const onGrid = gridEvidence(events, fine.offset, slot, gridTable(slot)) / weight;
	const stray = strayOf(events, fine.offset, slot, seconds);
	const last = Math.floor((seconds - fine.offset) / slot / BAR);
	const out = astray(events, fine.offset, slot, { first: 0, last });

	// Which of the two eighths of a beat is the beat: the one that is stressed
	const stressed = stressOn(events, fine.offset, slot);
	const beat = 2 * slot;
	const phase = fine.offset + (stressed < 0 ? slot : 0);
	// A beat measured a few ms before the sound sets in is its first all the same
	const firstBeat = phase + Math.ceil((begins - 0.06 - phase) / beat) * beat;

	// How much the next best says, among tempos that are really others
	const rival = [...heard.entries()].reduce(
		(most, [t, v]) => (Math.abs(t / top - 1) > 0.04 ? Math.max(most, v) : most),
		0
	);
	const clear = ramp(heard.get(top)! / Math.max(rival, 1e-9), 1, 1.4);
	const tempo = 30 / slot;
	const others = [tempo / 2, tempo * 2].filter(inRange);
	const steady = (1 - 0.6 * ramp(stray, 0.012, 0.04)) * (1 - 0.75 * ramp(out, 0.05, 0.25));
	// The probe's takes have 0.4 mostly; the two that had it the wrong way round 0.1 and 0.15
	const placed = 0.5 + 0.5 * ramp(Math.abs(stressed), 0.02, 0.25);
	return {
		tempo,
		firstBeat: Math.max(0, firstBeat),
		confidence:
			ramp(onGrid, 0.3, 0.9) *
			steady *
			placed *
			(0.4 + 0.6 * clear) *
			// About one in seven that could be counted two ways is counted the other way here
			(others.length ? 0.85 : 1),
		others
	};
}

/** How strongly the parts beat at a tempo: mostly by its eighths, a little by its beats. */
function pulse(parts: readonly OnsetEvent[][], perSecond: number, tempo: number): number {
	let sum = 0;
	for (const part of parts) {
		const weight = part.reduce((s, e) => s + e.weight, 0);
		const wave = (perBeat: number) => {
			let [re, im] = [0, 0];
			for (const e of part) {
				const a = (2 * Math.PI * perBeat * tempo * e.time) / 60;
				re += e.weight * Math.cos(a);
				im += e.weight * Math.sin(a);
			}
			return Math.hypot(re, im) / weight;
		};
		sum += 0.3 * wave(1) + wave(2) + 0.4 * wave(4);
	}
	// Twice or half the tempo beats as strongly: then the usual one it is, with the usual number of
	// things in a beat
	const far = Math.log2(tempo / USUAL) / 0.6;
	const crowd = Math.log2((perSecond * 60) / tempo / FILLED) / 0.7;
	return (sum / parts.length) * Math.exp(-0.5 * (far * far + crowd * crowd));
}
