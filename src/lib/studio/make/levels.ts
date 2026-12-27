// How loud a part made alone is beside what it takes the place of. The model plays each at whatever
// level it likes (basses at -14 to -27 dB where the band's had -19), and nobody can judge a take
// that is twice as loud as the last. So the clip's gain goes along when another take is chosen:
// what the person set stays, the difference between the sounds is made up for.
//
// Only parts made alone are turned up or down, and all on a clip against one other take: the band's
// stem, or a recording, which stay as they are. So to a part made alone and back again ends where it
// began.

import { SAMPLE_RATE } from '../../yue2/constants';
import { secondsPerBeat, type Clip, type Fit, type Project, type Take } from '../model';
import { beatSeconds } from './songs';

/** The most a take is turned up or down by itself, in dB: past that something else is wrong. */
export const MOST_TRIM = 12;

/** Part of a stored sound, in samples. */
export interface Stretch {
	assetId: string;
	from: number;
	frames: number;
}

/** What plays on a clip when an instrument is made alone for it. */
export interface Replaced {
	clipId: string;
	/** Clip.active and Clip.gain of then. */
	active: string | null;
	gain: number;
	/** What the new part is to be as loud as; null: there is no sound on the clip. */
	beside: Stretch | null;
	/** What plays, if that is another part made alone. */
	alone: Stretch | null;
}

/** A part made alone over one section, in dB. */
export interface StemLevel {
	level: number;
	/** What it was before the splitter took something away, if it did. */
	uncleaned?: number;
	/** Of what it is to be as loud as. */
	beside: number;
	was: Pick<Replaced, 'clipId' | 'active' | 'gain'> & { trim: number };
}

// ------------------------------------------------------------------------------------ measuring

/** Sums are taken over 0.1 s and added up to blocks of 0.4 s, one beginning at each. */
const STEP = SAMPLE_RATE / 10;
const BLOCK = 4;

/** The ear's curve as ITU-R BS.1770 has it at 48 kHz: b0 b1 b2 a1 a2 of the shelf and the low cut. */
const CURVE = [
	[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
	[1, -2, 1, -1.99004745483398, 0.99007225036621]
];

/** The power of each 0.1 s of one side, as loud as it is to the ear. */
function powers(side: Float32Array): Float64Array {
	const out = new Float64Array(Math.ceil(side.length / STEP));
	const [p, q] = CURVE;
	let [x1, x2, y1, y2, z1, z2] = [0, 0, 0, 0, 0, 0];
	for (let i = 0; i < side.length; i++) {
		const x = side[i];
		const y = p[0] * x + p[1] * x1 + p[2] * x2 - p[3] * y1 - p[4] * y2;
		const z = q[0] * y + q[1] * y1 + q[2] * y2 - q[3] * z1 - q[4] * z2;
		[x2, x1, y2, y1, z2, z1] = [x1, x, y1, y, z1, z];
		out[Math.floor(i / STEP)] += (z * z) / STEP;
	}
	return out;
}

const dB = (power: number) => 10 * Math.log10(power);

/**
 * How loud a sound is where it plays, in dB; null: it is silent. Rests don't count: a voice that
 * sings half the time is as loud as one that never stops. The two gates are those of BS.1770.
 */
export function loudness(sides: readonly Float32Array[]): number | null {
	if (!sides.length) return null;
	const all = sides.map(powers);
	const steps = all[0].length;
	const blocks: number[] = [];
	for (let k = 0; k < Math.max(1, steps - BLOCK + 1); k++) {
		let sum = 0;
		const end = Math.min(steps, k + BLOCK);
		for (const side of all) for (let i = k; i < end; i++) sum += side[i];
		if (end > k) blocks.push(sum / (end - k) / sides.length);
	}
	const mean = (of: number[]) => of.reduce((a, b) => a + b, 0) / of.length;
	const heard = blocks.filter((b) => dB(b) > -70);
	if (!heard.length) return null;
	const least = mean(heard) / 10;
	return dB(mean(heard.filter((b) => b > least)));
}

/** What a take plays over a clip, or over the rest of its section. */
export function stretchOf(
	take: Pick<Take, 'assetId' | 'from' | 'fit'>,
	beats: number,
	tempo: number
): Stretch | null {
	if (take.assetId === null) return null;
	const { offset, rate } = take.fit ?? { offset: 0, rate: 1 };
	const at = (seconds: number) => Math.max(0, Math.round((offset + seconds * rate) * SAMPLE_RATE));
	const from = at(take.from);
	const frames = at(take.from + beats * secondsPerBeat(tempo)) - from;
	return frames > 0 ? { assetId: take.assetId, from, frames } : null;
}

/** Of a sound that is in memory, planar: from one of its beats to another. */
export function between(
	planar: Float32Array,
	fit: Fit,
	[start, end]: readonly [number, number],
	tempo: number
): Float32Array[] {
	const n = planar.length / 2;
	const [from, to] = [start, end].map((beat) =>
		Math.min(n, Math.max(0, Math.round(beatSeconds(fit, beat, tempo) * SAMPLE_RATE)))
	);
	return [planar.subarray(from, to), planar.subarray(n + from, n + to)];
}

/** What of store/assets.ts it takes. */
export interface SoundReader {
	readSound(id: string, from: number, frames: number): Promise<Float32Array[]>;
}

/** null as well for a sound that is gone from the store: no take is lost over how loud it should be. */
async function loudnessOf(sounds: SoundReader, s: Stretch | null): Promise<number | null> {
	if (!s) return null;
	try {
		return loudness(await sounds.readSound(s.assetId, s.from, s.frames));
	} catch (err) {
		console.warn('A sound could not be measured.', err);
		return null;
	}
}

// ------------------------------------------------------------------------------------ gains

/** dB from one level to another, or 0 where one of them isn't known. */
const trimTo = (beside: number | null, level: number | null): number =>
	beside === null || level === null ? 0 : Math.min(MOST_TRIM, Math.max(-MOST_TRIM, beside - level));

const isAlone = (t: Take) => t.origin.type === 'solo';

/**
 * The take the parts made alone on a clip are measured against: one of those at hand, else the
 * band's stem, else what the person brought, else the first of them.
 */
function measureOf(clip: Clip, ...atHand: (Take | null)[]): Take | null {
	const all = [...atHand, ...clip.takes].filter((t): t is Take => t !== null && t.assetId !== null);
	const of = (test: (t: Take) => boolean) => all.find(test);
	return (
		of((t) => !isAlone(t) && atHand.includes(t)) ??
		of((t) => t.origin.type === 'split') ??
		of((t) => !isAlone(t)) ??
		clip.takes.find((t) => t.assetId !== null) ??
		null
	);
}

const takeOn = (clip: Clip, id: string | null) => clip.takes.find((t) => t.id === id) ?? null;

/** What a clip plays, for a part that will be made alone for it. */
export function replacedOn(clip: Clip, tempo: number): Replaced {
	const now = takeOn(clip, clip.active);
	const beside = measureOf(clip, now);
	return {
		clipId: clip.id,
		active: clip.active,
		gain: clip.gain,
		beside: beside && stretchOf(beside, clip.length, tempo),
		alone: now && isAlone(now) && now !== beside ? stretchOf(now, clip.length, tempo) : null
	};
}

/** A new part's level over a section, beside what it is to replace; null: there is nothing to go by. */
export async function levelBeside(
	sounds: SoundReader,
	sides: readonly Float32Array[],
	replaced: Replaced | null
): Promise<StemLevel | null> {
	const beside = replaced && (await loudnessOf(sounds, replaced.beside));
	const level = loudness(sides);
	if (!replaced || beside === null || level === null) return null;
	const { clipId, active, gain, alone } = replaced;
	const trim = trimTo(beside, await loudnessOf(sounds, alone));
	return { level, beside, was: { clipId, active, gain, trim } };
}

/** The gain of a clip that begins to play a new part made alone. */
export function gainWith(
	clip: Pick<Clip, 'id' | 'active' | 'gain'>,
	{ level, beside, was }: StemLevel
): number {
	// what the person has turned since counts, unless it was turned for another take
	const gain = clip.id === was.clipId && clip.active !== was.active ? was.gain : clip.gain;
	return gain - was.trim + trimTo(beside, level);
}

/** The gain of a clip whose part made alone was cleaned while it played: turned up for what is gone. */
export const gainCleaned = (
	gain: number,
	{ level, uncleaned = level, beside }: StemLevel
): number => gain - trimTo(beside, uncleaned) + trimTo(beside, level);

/**
 * The gain for a clip when the person chooses another of its takes, or none (null): with it a part
 * made alone is as loud as the band's. Give it to chooseTake() together with the take. Where no part
 * made alone comes or goes, the gain stays.
 */
export async function gainFor(
	sounds: SoundReader,
	p: Pick<Project, 'tracks' | 'tempo'>,
	clipId: string,
	takeId: string | null
): Promise<number> {
	const clip = p.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
	if (!clip) return 0;
	const [now, next] = [clip.active, takeId].map((id) => takeOn(clip, id));
	if (now === next || ![now, next].some((t) => t && isAlone(t))) return clip.gain;
	const measure = measureOf(clip, next, now);
	const level = (t: Take | null) => loudnessOf(sounds, t && stretchOf(t, clip.length, p.tempo));
	const beside = await level(measure);
	const trim = async (t: Take | null) =>
		t && t !== measure && isAlone(t) ? trimTo(beside, await level(t)) : 0;
	return clip.gain - (await trim(now)) + (await trim(next));
}
