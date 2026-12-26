// One line of the lyrics, from how it was spoken to how it sounds in the song: planned, then said
// again by the voice itself where it can be told how (Speaker.shape), else stretched and moved.

import { resample } from '../analysis/resample';
import { limit } from '../audio/limiter';
import { RATE } from '../audio/sound';
import {
	bendPitch,
	meanPitch,
	nearestTone,
	placesOf,
	planLine,
	wordsOf,
	type Plan,
	type Syllable
} from './plan';
import { LOUD_STEP, loudnessOf, marksOf, stretchVoice, type Knot } from './stretch';
import type { LineSound, Speaker, Spoken, VoiceLine } from './types';

/** Seconds between two values of the pitch that is wanted. */
const STEP = 0.005;
/** How much of its own movement the voice keeps about each tone: more of it when it only reads. */
const OWN = { read: 0.5, sing: 0.2 };
/** What is left of the silence before the first word and after the last, s. */
const HEAD = 0.06;
const TAIL = 0.15;
/** A line that runs into the next one goes out over this long, s. */
const CUT_SHORT = 0.06;

/** A voice that can be told holds a vowel this many times its own length, or it lets it die. */
const TOLD_HOLD = 3;
const TOLD_MOST = 0.6;
/** And a silence no longer than this: the rest of it is put in. */
const TOLD_REST = 0.12;

interface Laid {
	audio: Float32Array;
	plan: Plan;
	/** Where each sound is, in seconds of `audio`. */
	places: [number, number][];
	syllables: Syllable[];
}

/** A line as it is played. `spoken` is what speaker.speak() gave for its text and sex. */
export async function makeLine(
	speaker: Speaker,
	spoken: Spoken,
	line: VoiceLine
): Promise<LineSound> {
	const { audio, plan, places } = await layLine(speaker, spoken, line);
	const wordOf = wordsOf(spoken.sounds, line.words);
	const most = Math.max(0, Math.round((line.room - plan.start) * speaker.rate));
	return {
		audio: inBits(cutShort(audio, most, Math.round(CUT_SHORT * speaker.rate)), speaker.rate),
		at: plan.start,
		words: line.words.flatMap((_, w) => {
			const first = wordOf.indexOf(w);
			return first < 0 ? [] : [places[first][0]];
		})
	};
}

function cutShort(audio: Float32Array, most: number, fade: number): Float32Array {
	if (audio.length <= most) return audio;
	const out = audio.slice(0, most);
	fadeOut(out, most, Math.min(fade, most));
	return out;
}

/** At the project's rate, and no louder than can be said in 16 bits. */
function inBits(audio: Float32Array, rate: number): Int16Array<ArrayBuffer> {
	const out = Float32Array.from(resample(audio, rate, RATE));
	if (out.length) limit([out]);
	return Int16Array.from(out, (x) => Math.round(x * 32767));
}

/** Over `n` samples up to `end`. */
function fadeOut(audio: Float32Array, end: number, n: number) {
	for (let i = 0; i < n; i++) {
		const at = end - n + i;
		if (at >= 0 && at < audio.length) audio[at] *= 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / n);
	}
}

/** makeLine() before the last touches, with what was planned, for the specs. */
export async function layLine(speaker: Speaker, spoken: Spoken, line: VoiceLine): Promise<Laid> {
	const { sounds } = spoken;
	const wordOf = wordsOf(sounds, line.words);
	const plan = planLine(sounds, line.words, line.notes, line.room, line.way);
	trim(plan, wordOf);
	const places = placesOf(plan);
	const lay = speaker.shape ? tellIt : moveIt;
	const { audio, syllables } = await lay(speaker, spoken, line, plan, places, wordOf);
	letGo(audio, speaker.rate, plan, places, spoken, wordOf);
	return { audio, plan, places, syllables };
}

/** Next to no silence before the first word and after the last. */
function trim(plan: Plan, wordOf: readonly number[]) {
	const { lengths } = plan;
	const first = wordOf.findIndex((w) => w >= 0);
	const last = wordOf.findLastIndex((w) => w >= 0);
	const shorten = (from: number, to: number, most: number) => {
		const now = lengths.slice(from, to).reduce((a, b) => a + b, 0);
		if (now <= most) return 0;
		for (let i = from; i < to; i++) lengths[i] *= most / now;
		return now - most;
	};
	plan.start += shorten(0, first, HEAD);
	shorten(last + 1, lengths.length, TAIL);
}

type Lay = (
	speaker: Speaker,
	spoken: Spoken,
	line: VoiceLine,
	plan: Plan,
	places: [number, number][],
	wordOf: readonly number[]
) => Promise<{ audio: Float32Array<ArrayBuffer>; syllables: Syllable[] }>;

/** What every vowel is to be on, `pitch` being the voice's own at the line's new times. */
function syllablesOf(
	spoken: Spoken,
	line: VoiceLine,
	plan: Plan,
	places: readonly [number, number][],
	pitch: Float32Array
): Syllable[] {
	// nothing to follow: it speaks as it does
	if (!plan.beats.length) return [];
	if (line.way === 'sing')
		return plan.beats.map(({ sound, notes }) => {
			const [from, to] = places[sound];
			const tones = notes.map((n, i) => ({
				from: i ? Math.max(from, n.at - plan.start) : from,
				midi: n.midi + line.octave
			}));
			return { from, to, tones };
		});
	return spoken.sounds.flatMap((s, i) => {
		if (!s.vowel) return [];
		const [from, to] = places[i];
		const own = meanPitch(pitch, STEP, from, to);
		if (!(own > 0)) return [];
		const at = from + plan.start;
		const chord = line.chords.findLast((c) => c.at <= at + 0.02) ?? line.chords[0];
		return { from, to, tones: [{ from, midi: nearestTone(own, chord?.classes ?? []) }] };
	});
}

/** Straight on from one knot to the next, and `clamped` outside them. */
function follow(knots: readonly Knot[], x: number, from: 'out' | 'src', to: 'out' | 'src'): number {
	let k = 0;
	while (k + 2 < knots.length && knots[k + 1][from] <= x) k++;
	const a = knots[k];
	const b = knots[k + 1];
	const share = (x - a[from]) / Math.max(1e-6, b[from] - a[from]);
	return a[to] + (b[to] - a[to]) * Math.min(1, Math.max(0, share));
}

/** The voice's own pitch at the line's new times, every STEP. */
function ownPitch(
	spoken: Spoken,
	seconds: number,
	sourceOf: (seconds: number) => number
): Float32Array {
	const { pitch, hop } = spoken;
	return Float32Array.from({ length: Math.ceil(seconds / STEP) }, (_, i) => {
		const at = Math.floor(sourceOf((i + 0.5) * STEP) / hop);
		return pitch[Math.min(pitch.length - 1, Math.max(0, at))];
	});
}

const valueAt = (list: Float32Array, seconds: number) =>
	list[Math.min(list.length - 1, Math.max(0, Math.floor(seconds / STEP)))];

/**
 * A vowel held from `a` to `z` that was said from `s` to `e`: its beginning and its dying away keep
 * their time, and what is longer is the loud part between them.
 */
function holdKnots(a: number, z: number, s: number, e: number, loud: Float32Array): Knot[] {
	const first = Math.round(s / LOUD_STEP);
	const own = loud.subarray(first, Math.round(e / LOUD_STEP));
	const top = own.reduce((m, x) => Math.max(m, x), -Infinity);
	const lastLoud = first + own.findLastIndex((x) => x > top - 9);
	const from = s + Math.min(0.05, (e - s) * 0.35);
	const to = Math.max(from + 0.03, Math.min(e - 0.02, lastLoud * LOUD_STEP - 0.01));
	// what comes after it has died away is no part of the note
	const tail = Math.min(e - to, 0.06);
	const longer = z - a - (to + tail - s);
	if (to - from < 0.03 || e - s < 0.06 || longer < 0.01) return [];
	return [
		{ out: a + (from - s), src: from },
		{ out: z - tail, src: to },
		{ out: z, src: to + tail }
	];
}

/**
 * The voice says it nearly at the lengths wanted, and at the pitch wanted. What it would not hold is
 * held afterwards; its pitch is known then, as it was told.
 */
const tellIt: Lay = async (speaker, spoken, line, plan, places, wordOf) => {
	const { sounds, hop } = spoken;
	const { lengths, rests } = plan;
	const end = places[places.length - 1][1];

	const hops = lengths.map((length, i) => {
		const own = sounds[i].to - sounds[i].from;
		const most = Math.max(own, Math.min(TOLD_HOLD * own, TOLD_MOST));
		const told = sounds[i].vowel ? Math.min(length, most) : length;
		return Math.max(wordOf[i] >= 0 ? 1 : 0, Math.round(told / hop));
	});
	rests.forEach((rest, i) => {
		if (rest) hops[i - 1] += Math.round(Math.min(rest, TOLD_REST) / hop);
	});

	const knots: Knot[] = [];
	const held: { knot: number; a: number; z: number; s: number; e: number }[] = [];
	let s = 0;
	places.forEach(([a, z], i) => {
		const e = s + hops[i] * hop;
		const rest = rests[i + 1] ?? 0;
		knots.push({ out: a, src: s });
		if (rest) {
			// said short, and then nothing until the next word
			const said = Math.min(rest, TOLD_REST) * 0.6;
			if (z > a) knots.push({ out: z, src: s + (z - a) });
			knots.push({ out: z + said, src: s + (z - a) + said, rest: true });
		} else if (sounds[i].vowel && z - a > Math.max(0.12, 1.02 * (sounds[i].to - sounds[i].from))) {
			held.push({ knot: knots.length, a, z, s, e });
		}
		s = e;
	});
	knots.push({ out: end, src: s });

	const spokenAt = places.map(([out], i): Knot => ({ out, src: sounds[i].from }));
	spokenAt.push({ out: end, src: sounds[sounds.length - 1].to });
	const own = ownPitch(spoken, end, (t) => follow(spokenAt, t, 'out', 'src'));
	const syllables = syllablesOf(spoken, line, plan, places, own);
	const wanted = bendPitch(own, STEP, syllables, OWN[line.way]);
	const told = Float32Array.from({ length: hops.reduce((a, b) => a + b, 0) }, (_, i) =>
		valueAt(wanted, follow(knots, (i + 0.5) * hop, 'src', 'out'))
	);

	const said = await speaker.shape!(line.text, line.sex, hops, told);
	const loud = loudnessOf(said, speaker.rate);
	for (const h of held.reverse()) knots.splice(h.knot, 0, ...holdKnots(h.a, h.z, h.s, h.e, loud));
	const marks = marksOf(said, speaker.rate, told, hop);
	const want = (t: number) => valueAt(wanted, t);
	return { audio: stretchVoice(said, speaker.rate, marks, knots, want, end, 0.5), syllables };
};

/** The sound of a voice that can't be told, stretched and moved. */
const moveIt: Lay = async (speaker, spoken, line, plan, places) => {
	const { sounds, audio } = spoken;
	if (!audio) throw new Error('A voice without shape() has to give its sound.');
	const end = places[places.length - 1][1];
	const loud = loudnessOf(audio, speaker.rate);
	const knots: Knot[] = [];
	places.forEach(([a, z], i) => {
		const { from, to, vowel } = sounds[i];
		if (plan.rests[i]) {
			// where the voice is quietest just before the word: its first breath belongs to it
			const quiet = quietest(loud, Math.max(from - 0.06, soundBefore(sounds, i) + 0.02), from);
			while (knots.length > 1 && knots[knots.length - 1].src >= quiet - 0.005) knots.pop();
			knots.push({ out: places[i - 1][1] - (from - quiet), src: quiet, rest: true });
			knots.push({ out: a - (from - quiet), src: quiet });
		}
		knots.push({ out: a, src: from });
		if (vowel && z - a > (to - from) * 1.02 + 0.01) knots.push(...holdKnots(a, z, from, to, loud));
	});
	knots.push({ out: end, src: sounds[sounds.length - 1].to });

	const own = ownPitch(spoken, end, (t) => follow(knots, t, 'out', 'src'));
	const syllables = syllablesOf(spoken, line, plan, places, own);
	const marks = marksOf(audio, speaker.rate, spoken.pitch, spoken.hop);
	const wanted = syllables.length ? bendPitch(own, STEP, syllables, OWN[line.way]) : null;
	const want = wanted && ((t: number) => valueAt(wanted, t));
	return { audio: stretchVoice(audio, speaker.rate, marks, knots, want, end), syllables };
};

/** Where the last sound before this one that takes any time begins. */
function soundBefore(sounds: Spoken['sounds'], i: number): number {
	let k = i - 1;
	while (k > 0 && sounds[k].to - sounds[k].from < 1e-4) k--;
	return sounds[k].from;
}

function quietest(loud: Float32Array, from: number, to: number): number {
	let best = to;
	let least = Infinity;
	for (let t = to; t >= from; t -= LOUD_STEP) {
		const now = loud[Math.round(t / LOUD_STEP)] ?? -70;
		if (now < least - 0.5) {
			least = now;
			best = t;
		}
	}
	return best;
}

/** A held vowel with nothing after it lets go, or it stops like a machine; then there is silence. */
function letGo(
	audio: Float32Array,
	rate: number,
	{ lengths, rests }: Plan,
	places: readonly [number, number][],
	{ sounds }: Spoken,
	wordOf: readonly number[]
) {
	sounds.forEach(({ vowel, from, to }, i) => {
		let next = i + 1;
		while (next < sounds.length && !rests[next] && lengths[next] < 1e-4) next++;
		const over = rests[next] || wordOf.slice(i + 1).every((w) => w < 0);
		if (!vowel || !over || lengths[i] < 1.15 * (to - from)) return;
		const end = Math.round(places[i][1] * rate);
		fadeOut(audio, end, Math.round(Math.min(0.09, lengths[i] / 3) * rate));
		audio.fill(0, end, rests[next] ? end + Math.round(rests[next] * 0.6 * rate) : undefined);
	});
}
