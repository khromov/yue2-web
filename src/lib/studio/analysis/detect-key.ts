// The key of a sound or of a line of notes: which of the twenty-four has its notes sounding for as
// long as pieces in that key usually have them.

import { CHROMA_RATE, chromaOf, type Chroma } from './chroma';
import { commonKeys } from '../theory/keys';
import { noteClass } from '../theory/notes';
import { ramp } from './grid';
import { monoAt, type Sound } from './resample';

export interface KeyEstimate {
	/** As a score has it: "C", "Am", "F#m", "Bb". */
	key: string;
	/** 0..1. Low as well when the relative key (C for Am) is nearly as likely. */
	confidence: number;
	/** All twenty-four, the likeliest first, with their likeness -1..1. */
	ranking: { key: string; score: number }[];
}

/**
 * How long each note of the scale sounds in a key, from its first note up in semitones: as counted
 * by Albrecht and Shanahan (Music Perception 31, 2013) in a corpus of about a thousand pieces.
 */
const MAJOR = [0.238, 0.006, 0.111, 0.006, 0.137, 0.094, 0.016, 0.214, 0.009, 0.08, 0.008, 0.081];
const MINOR = [0.22, 0.006, 0.104, 0.123, 0.019, 0.103, 0.012, 0.214, 0.062, 0.022, 0.061, 0.052];

const CANDIDATES = [
	...commonKeys('major').map((k) => ({ key: k.name, tonic: noteClass(k.tonic)!, profile: MAJOR })),
	...commonKeys('minor').map((k) => ({ key: k.name, tonic: noteClass(k.tonic)!, profile: MINOR }))
].map((k) => ({ ...k, scale: (k.tonic + (k.profile === MINOR ? 3 : 0)) % 12 }));

/** The lead over the next key that makes sure of it. */
const LEAD = 0.1;
/**
 * And over the relative one, which has the same notes. Of 104 takes written in A minor 21 came out
 * as C, with a lead of up to 0.15; a loop of Am F C G, which is in either, has 0.12 to 0.2.
 */
const RELATIVE_LEAD = [0.05, 0.35] as const;

export function findKey(sound: Sound): KeyEstimate {
	return keyOfChroma(chromaOf(monoAt(sound, CHROMA_RATE)));
}

export function keyOfChroma(chroma: Chroma): KeyEstimate {
	const sums = new Float64Array(12);
	for (let f = 0; f < chroma.frames; f++)
		for (let c = 0; c < 12; c++) sums[c] += chroma.data[f * 12 + c];
	return keyOfWeights(sums);
}

/** From how much of each pitch class there is, C first. */
export function keyOfWeights(weights: ArrayLike<number>): KeyEstimate {
	const all = CANDIDATES.map(({ key, scale, tonic, profile }) => ({
		key,
		scale,
		score: correlation(weights, (c) => profile[(c - tonic + 12) % 12])
	})).sort((a, b) => b.score - a.score);
	const [first, ...rest] = all;
	const lead = (relative: boolean) =>
		first.score - rest.find((k) => (k.scale === first.scale) === relative)!.score;
	// Alike at all, and more so than the next ones
	const sure = ramp(first.score, 0.4, 0.8);
	const alone = Math.min(ramp(lead(false), 0, LEAD), ramp(lead(true), ...RELATIVE_LEAD));
	return {
		key: first.key,
		confidence: sure * (0.25 + 0.75 * alone),
		ranking: all.map(({ key, score }) => ({ key, score }))
	};
}

function correlation(a: ArrayLike<number>, b: (i: number) => number): number {
	let [ma, mb] = [0, 0];
	for (let i = 0; i < 12; i++) {
		ma += a[i] / 12;
		mb += b(i) / 12;
	}
	let [ab, aa, bb] = [0, 0, 0];
	for (let i = 0; i < 12; i++) {
		const [x, y] = [a[i] - ma, b(i) - mb];
		ab += x * y;
		aa += x * x;
		bb += y * y;
	}
	return aa > 1e-12 ? ab / Math.sqrt(aa * bb) : 0;
}
