// Where every sound of a spoken line goes in the song, and how high it is: the same plan for a
// voice that can be told and for one whose sound is moved afterwards (line.ts). Pure.

import type { LineNote, LineWord, SpokenSound, Way } from './types';

/** How far speech may be bent before it is better to be early or late. */
interface Limits {
	/** A vowel: this many times its own length, and this many seconds, at the most. */
	hold: number;
	holdMost: number;
	/** A consonant, times its own length. */
	soft: number;
	/** The shortest anything gets in a hurry, times its own length. */
	hurry: number;
}

export const LIMITS: Readonly<Record<Way, Limits>> = {
	read: { hold: 1.8, holdMost: 0.45, soft: 1.25, hurry: 0.65 },
	sing: { hold: 5, holdMost: 0.8, soft: 1.3, hurry: 0.6 }
};
/** The shortest silence that is heard as one, s. */
const SHORTEST_REST = 0.08;
/** What the last word leaves free before the next line, s. */
const BREATH = 0.1;

/** A vowel with the notes it has. */
export interface Beat {
	sound: number;
	/** One at least; the first is where it begins. */
	notes: readonly LineNote[];
	/** The vowel that carries its word. */
	strong: boolean;
	word: number;
}

export interface Plan {
	/** Seconds each sound lasts, and the silence before it. */
	lengths: number[];
	rests: number[];
	/** Where the first sound begins, in seconds from the line's start: before it, mostly. */
	start: number;
	/** Every vowel that has a note, whether the way pins it there or not. */
	beats: Beat[];
	/** How late each pinned vowel comes, s: where there are more words than the bars have room for. */
	late: number[];
}

/** Which of the sung words each sound belongs to; -1: it is a silence. */
export function wordsOf(sounds: readonly SpokenSound[], words: readonly LineWord[]): number[] {
	let last = 0;
	return sounds.map(({ at }) => {
		if (at < 0) return -1;
		const own = words.findIndex((w) => at >= w.from && at < w.to);
		// what no word of the lyrics accounts for goes with the one before it
		if (own >= 0) last = own;
		return last;
	});
}

const weight = (s: SpokenSound) => (s.stress === 1 ? 2 : s.stress === 2 ? 1 : 0);

/**
 * Each vowel to its notes, word by word: how many syllables a word has is counted differently by a
 * dictionary and by who writes a tune ("every", "fire"), and one word's surplus must not move the
 * next. With fewer notes than syllables neighbours share one; with more the last syllable has the rest.
 */
export function giveNotes(
	sounds: readonly SpokenSound[],
	wordOf: readonly number[],
	words: readonly LineWord[],
	notes: readonly LineNote[]
): Beat[] {
	const total = words.reduce((sum, w) => sum + w.syllables, 0);
	if (!total || !notes.length) return [];
	const noteOf = (syllable: number) =>
		total > notes.length ? Math.floor((syllable * notes.length) / total) : syllable;
	const out: Beat[] = [];
	let before = 0;
	words.forEach(({ syllables }, word) => {
		const vowels = sounds.flatMap((s, i) => (s.vowel && wordOf[i] === word ? [i] : []));
		if (vowels.length && syllables) {
			const strong = vowels.reduce((a, i) => (weight(sounds[i]) > weight(sounds[a]) ? i : a));
			let last = -1;
			vowels.forEach((sound, k) => {
				const first = vowels.length > syllables ? Math.floor((k * syllables) / vowels.length) : k;
				const end = k === vowels.length - 1 ? syllables : first + 1;
				const from = noteOf(before + first);
				const to =
					before + end === total
						? Math.max(notes.length, from + 1)
						: Math.max(from + 1, noteOf(before + end));
				if (from === last) {
					// it shares the note of the vowel before it
					if (sound === strong) out[out.length - 1].strong = true;
					return;
				}
				last = from;
				out.push({ sound, notes: notes.slice(from, to), strong: sound === strong, word });
			});
		}
		before += syllables;
	});
	// two words on one note: the first is on it, the other follows
	return out.filter((b, i) => !i || b.notes[0].at > out[i - 1].notes[0].at + 1e-3);
}

/** Where the sounds of a plan begin and end, in seconds from the first. */
export function placesOf({ lengths, rests }: Pick<Plan, 'lengths' | 'rests'>): [number, number][] {
	let at = 0;
	return lengths.map((length, i) => {
		const from = at + rests[i];
		at = from + length;
		return [from, at];
	});
}

const sum = (list: readonly number[], from: number, to: number) => {
	let all = 0;
	for (let i = from; i < to; i++) all += list[i];
	return all;
};

/** `room`: seconds from the line's start until the next line's. */
export function planLine(
	sounds: readonly SpokenSound[],
	words: readonly LineWord[],
	notes: readonly LineNote[],
	room: number,
	way: Way
): Plan {
	const wordOf = wordsOf(sounds, words);
	const own = sounds.map((s) => s.to - s.from);
	const beats = giveNotes(sounds, wordOf, words, notes);
	const end = wordOf.findLastIndex((w) => w >= 0) + 1;
	const pinned = way === 'read' ? beats.filter((b) => b.strong) : beats;
	if (!pinned.length) return atItsPace(sounds, own, end, room, LIMITS[way].hurry);

	const lengths = [...own];
	const rests = own.map(() => 0);
	const late: number[] = [];
	const [{ sound: head, notes: headNotes }] = pinned;
	let now = headNotes[0].at;
	pinned.forEach((beat, k) => {
		late.push(now - beat.notes[0].at);
		const next = pinned[k + 1];
		const to = next?.sound ?? end;
		// where its word's last note stops, the voice does
		const carried = way === 'read' ? beats.findLast((b) => b.word === beat.word)! : beat;
		const lastNote = carried.notes[carried.notes.length - 1];
		const goal = next ? next.notes[0].at : Math.min(room - BREATH, lastNote.at + lastNote.long);
		const spare = goal - now - sum(own, beat.sound, to);
		if (spare < 0) {
			const pace = Math.max(LIMITS[way].hurry, 1 + spare / sum(own, beat.sound, to));
			for (let i = beat.sound; i < to; i++) lengths[i] *= pace;
		} else {
			/** The first sound of the next word, where a silence may be. */
			const edge = next ? firstOfNextWord(wordOf, beat, to) : -1;
			const nextStart =
				edge < 0 ? goal : (beats.find((b) => b.word === wordOf[edge])?.notes[0].at ?? goal);
			const air = Math.min(spare, Math.max(0, nextStart - lastNote.at - lastNote.long));
			const held = (i: number) =>
				sounds[i].vowel && (way === 'sing' ? i === beat.sound : wordOf[i] === beat.word);
			fill({ from: beat.sound, to, edge, last: !next, spare, air, held, own, way }, lengths, rests);
		}
		now += sum(lengths, beat.sound, to) + (rests[to] ?? 0) + sum(rests, beat.sound + 1, to);
	});
	return { lengths, rests, start: headNotes[0].at - sum(lengths, 0, head), beats, late };
}

function firstOfNextWord(wordOf: readonly number[], beat: Beat, to: number): number {
	for (let i = beat.sound + 1; i <= to; i++)
		if (wordOf[i] >= 0 && wordOf[i] !== beat.word) return i;
	return -1;
}

interface Stretch {
	/** From a pinned vowel up to the next. */
	from: number;
	to: number;
	edge: number;
	/** Nothing comes after it: what isn't needed is left. */
	last: boolean;
	/** Seconds to spread, of which `air` are to be silent. */
	spare: number;
	air: number;
	held: (sound: number) => boolean;
	own: readonly number[];
	way: Way;
}

/** Room to spare: vowels take what they can, consonants a little, and the rest is silence. */
function fill(s: Stretch, lengths: number[], rests: number[]) {
	const { hold, holdMost, soft } = LIMITS[s.way];
	const more = (i: number) =>
		s.held(i) ? Math.max(0, Math.min(holdMost, s.own[i] * hold) - s.own[i]) : s.own[i] * (soft - 1);
	const some = (list: number[]) => list.filter((i) => s.own[i] > 0);
	const all = Array.from({ length: s.to - s.from }, (_, i) => i + s.from);
	// the next word's own beginning is said as it is, unless there is next to nothing to spread
	const able = some(all.filter((i) => s.edge < 0 || i < s.edge || s.spare < SHORTEST_REST));
	const most = able.reduce((n, i) => n + more(i), 0);

	let add = Math.min(s.spare, most);
	if (s.edge >= 0) {
		const rest = Math.max(s.spare - add, s.air);
		// a silence too short to be one is filled, or made long enough
		if (rest >= SHORTEST_REST) add = Math.max(0, Math.min(add, s.spare - rest));
		else if (rest < SHORTEST_REST / 2) add = s.spare;
		else add = Math.max(0, s.spare - SHORTEST_REST);
		rests[s.edge] += s.spare - add;
	} else if (!s.last) {
		// no silence inside a word: its vowel is held for as long as it takes
		add = s.spare;
	}
	const within = Math.min(add, most);
	if (most > 0) for (const i of able) lengths[i] += (within * more(i)) / most;
	if (add > within) {
		const vowels = able.filter(s.held);
		const total = vowels.reduce((n, i) => n + s.own[i], 0) || 1;
		for (const i of vowels) lengths[i] += ((add - within) * s.own[i]) / total;
	}
}

/** Words with nothing to follow: said from the line's beat on, faster only if the next line comes. */
function atItsPace(
	sounds: readonly SpokenSound[],
	own: readonly number[],
	end: number,
	room: number,
	hurry: number
): Plan {
	const first = Math.max(
		0,
		sounds.findIndex((s) => s.vowel)
	);
	const pace = Math.max(hurry, Math.min(1, (room - BREATH) / Math.max(0.01, sum(own, first, end))));
	const lengths = own.map((n) => n * pace);
	return { lengths, rests: own.map(() => 0), start: -sum(lengths, 0, first), beats: [], late: [] };
}

// ------------------------------------------------------------------------------------ pitch

/** A vowel's place, and what it is to be sung on: from where on, and how high. */
export interface Syllable {
	from: number;
	to: number;
	tones: readonly { from: number; midi: number }[];
}

/** The tone of a chord nearest to a pitch, in any octave; the pitch itself when there is no chord. */
export function nearestTone(midi: number, classes: readonly number[]): number {
	let best = midi;
	let off = Infinity;
	for (let tone = Math.floor(midi) - 7; tone <= midi + 7; tone++)
		if (classes.includes(((tone % 12) + 12) % 12) && Math.abs(tone - midi) < off) {
			best = tone;
			off = Math.abs(tone - midi);
		}
	return best;
}

/** Semitones, a multiple of 12, that bring a tune nearest to a voice: rather above its middle than below. */
export function octaveFor(tune: readonly number[], middle: number): number {
	if (!tune.length) return 0;
	const sorted = [...tune].sort((a, b) => a - b);
	// || 0: never -0, which is another number where lines are compared
	return 12 * Math.round((middle + 1 - sorted[sorted.length >> 1]) / 12) || 0;
}

/** Seconds from one note to the next, centred on where the next begins. */
const GLIDE = 0.07;
/** The voice's own movement goes no further from a note than this many semitones. */
const WANDER = 4;

export function meanPitch(pitch: Float32Array, hop: number, from: number, to: number): number {
	let all = 0;
	let n = 0;
	const end = Math.max(to / hop, from / hop + 1);
	for (let i = Math.max(0, Math.round(from / hop)); i < end && i < pitch.length; i++)
		if (pitch[i] > 0) {
			all += pitch[i];
			n++;
		}
	return n ? all / n : NaN;
}

/**
 * The pitch wanted, a value every `hop` seconds: from tone to tone with short glides, and `own` of the
 * voice's movement about them, so that it is still somebody speaking.
 */
export function bendPitch(
	pitch: Float32Array,
	hop: number,
	syllables: readonly Syllable[],
	own: number
): Float32Array {
	const out = Float32Array.from(pitch);
	const tones = syllables.flatMap((s) => {
		const mean = meanPitch(pitch, hop, s.from, s.to);
		return s.tones.map((t) => ({ ...t, mean: mean > 0 ? mean : t.midi }));
	});
	if (!tones.length) return out;
	let k = 0;
	for (let i = 0; i < out.length; i++) {
		const t = (i + 0.5) * hop;
		while (k + 1 < tones.length && tones[k + 1].from - GLIDE / 2 <= t) k++;
		const b = tones[k];
		const a = tones[k - 1] ?? b;
		const x = Math.min(1, Math.max(0, (t - b.from) / GLIDE + 0.5));
		const over = x * x * (3 - 2 * x);
		const centre = a.mean + (b.mean - a.mean) * over;
		const wander = pitch[i] > 0 ? Math.max(-WANDER, Math.min(WANDER, pitch[i] - centre)) : 0;
		out[i] = a.midi + (b.midi - a.midi) * over + own * wander;
	}
	return out;
}
