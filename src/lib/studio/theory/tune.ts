// A tune for words that have none: what the singer is given in the score where the person wrote no
// melody. With rests there the model left 7 of 17 takes unsung, with a line of notes none of 10. So
// this is a guide and no more: one note a syllable, stressed ones on the beats, tones of the chord
// there and steps between them, within what a voice reaches, with air after every line.
//
// Rhythm and pitch are each a row of choices, and the row that costs least is taken; the seed tips
// the scales a little, so another seed is another tune. What the costs are measured against is 60
// scores the model wrote itself: 30 % of a singer's notes stay where the last one was, 43 % go a
// step, 17 % a third, and of 41 choruses 31 lie above their verse.
//
// Voices are written an octave above where they are heard: so it was in 12 takes of a voice alone
// and 24 with a band.

import { compareLines, fitSection, paceOf, type LyricLine } from '../lyrics/meter';
import type { Lang } from '../lyrics/syllables';
import {
	beatsPerBar,
	SECTION_KINDS,
	type Meter,
	type Note,
	type Project,
	type Section,
	type SectionKind
} from '../model';
import { chordClasses, chordTones, nearestChord, type Chord } from './chords';
import { keyOf, type Key } from './keys';
import { pulsesOf, scaleOver } from './lines';
import { mod, noteClass } from './notes';
import { isSung } from './score';
import { chordAt, chordsByBar, mergeChords, SAME } from './spans';

export type TuneSong = Pick<Project, 'tempo' | 'meter' | 'key' | 'style' | 'sections'>;

/** The grid all of it lies on, in quarter notes: the score's sixteenths. */
const GRID = 0.25;

const onGrid = (beat: number) => Math.round(beat / GRID) * GRID;

// ------------------------------------------------------------------------------------ the voice

export interface Voice {
	/** The lowest and highest note it is given. */
	low: number;
	high: number;
	/** The middle of a verse. */
	middle: number;
	/** Speech in time: next to no tune. */
	rap: boolean;
}

/** The singer a style line asks for. */
export function voiceOf(style: string): Voice {
	const rap = /\brap(?:s|ped|pers?|ping)?\b/i.test(style);
	// of a duet the one named first
	const [woman, man] = [
		/\b(?:female|wom[ae]n|girls?|lady|sopranos?|altos?)\b(?! sax)/i,
		/\b(?:male|m[ae]n|boys?|baritones?|tenors?|bass vocals?)\b(?! sax)/i
	].map((words) => {
		const at = style.search(words);
		return at < 0 ? Infinity : at;
	});
	if (woman < man) return { low: 66, high: 81, middle: 72.5, rap };
	if (man < woman) return { low: 57, high: 74, middle: 63.5, rap };
	return { low: 60, high: 79, middle: 67.5, rap };
}

/** How far above a verse the tune lies, in semitones. */
const LIFT: Partial<Record<SectionKind, number>> = {
	'pre-chorus': 1.5,
	chorus: 3.5,
	'post-chorus': 3.5,
	bridge: 2
};

/** How far from its middle a tune goes, in semitones. */
const REACH = 6.5;

/** How much of its room a line fills with notes; the rest is air or the band. */
const FILL: Partial<Record<SectionKind, number>> = {
	chorus: 0.8,
	'post-chorus': 0.8,
	bridge: 0.72
};

// ------------------------------------------------------------------------------------ chance

/** A number in 0..1 that is always the same for the same numbers, whatever else is asked. */
function chance(...of: number[]): number {
	let h = 0x9e3779b9;
	for (const x of of) {
		h = Math.imul(h ^ (x | 0), 0x85ebca6b);
		h ^= h >>> 13;
		h = Math.imul(h, 0xc2b2ae35);
		h ^= h >>> 16;
	}
	return (h >>> 0) / 2 ** 32;
}

/** What chance() is asked about, so that no two questions get one answer. */
const ABOUT = { fill: 1, start: 2, rhythm: 3, feel: 4, shape: 5, height: 6, pitch: 7 } as const;

// ------------------------------------------------------------------------------------ the words

/** One syllable to sing. */
interface Syllable {
	/** 0..1: how much it wants to be on a beat. A guess, by the word: nothing here can hear. */
	stress: number;
	/** The line breathes after it: there is a comma. */
	comma: boolean;
}

const words = (list: string) => new Set(list.split(' '));

/** Words said in passing. */
const LIGHT: Record<Lang, ReadonlySet<string>> = {
	en: words(
		"a an the and or but nor of to in on at by for from with as is are am was were be been it its it's i i'm i'll i've i'd you you're you'll your he she we we're they me my his her our their us him them that that's this these so if when while than can could will would shall should have has had do does did who there's 'cause till into just like"
	),
	sv: words(
		'en ett den det de dom och eller men att av i på till från för med som är var vara jag du han hon vi ni mig dig sig oss er min din sin vår om när så kan ska vill har hade då än'
	),
	uk: words(
		'і й та а але у в на до з із зі за від для по що як це я ти він ми ви ви мій твій мене тебе не б би же ж то бо чи під при над без'
	)
};

/** Words of two syllables and more whose second is the strong one, by how they begin. */
const SECOND: Partial<Record<Lang, RegExp>> = {
	en: /^(?:a(?:bout|bove|cross|fraid|gain|go|head|live|llow|lone|long|lready|mong|part|rise|round|rrive|sleep|wake|ware|way)|be(?:cause|come|fore|gin|gan|gun|hind|lieve|long|low|neath|side|tray|tween|yond)|de(?:cide|lay|ny|sire|part|stroy|fend|serve)|en(?:ough|joy)|escape|ex(?:cept|plain|pect|ist|plode)|for(?:ever|get|give|got)|goodbye|in(?:side|stead)|myself|perhaps|pre(?:tend|fer|pare)|re(?:ceive|gret|lease|main|member|mind|peat|ply|turn|veal)|sur(?:prise|render|vive|round)|to(?:day|night|morrow|gether|ward)|un(?:til|less|known)|upon|with(?:in|out)|yourself)/,
	sv: /^(?:be(?:rätt|tal|gär|höv|var|sked)|för(?:stå|låt|sv|lor|sök|änd|äls|ut|bi)|genom|i(?:gen|hop|kväll|dag|mor|natt|från|bland)|till(?:bak|samm|s))/
};

/** The strengths of a word's syllables. */
function stresses(word: string, count: number, lang: Lang): number[] {
	const text = word.toLowerCase().replace(/[’ʼ‘]/g, "'");
	if (LIGHT[lang].has(text)) return Array<number>(count).fill(0.2);
	if (count === 1) return [0.85];
	// Where a Ukrainian word is stressed its letters don't tell
	if (lang === 'uk') return Array<number>(count).fill(0.5);
	const strong = SECOND[lang]?.test(text) ? 1 : 0;
	return Array.from({ length: count }, (_, i) =>
		i === strong ? 1 : (i - strong) % 2 ? 0.1 : 0.45
	);
}

/** A script nothing is known about still has words to sing: a syllable for two or three letters. */
const guessed = (word: string) =>
	/\p{L}/u.test(word) ? Math.max(1, Math.round([...word].length / 2.5)) : 0;

/** What of a line is sung: its words, or those in brackets where the section has nothing else. */
function syllablesOf(line: LyricLine, aside: boolean): Syllable[] {
	const sung = line.words.filter((w) => w.aside === aside);
	const known = sung.some((w) => w.syllables > 0);
	return sung.flatMap((w) => {
		const count = known ? w.syllables : guessed(w.text);
		const next = line.words.find((other) => other.start >= w.end);
		const comma = next !== undefined && /[,.;:!?…–—]/.test(line.text.slice(w.end, next.start));
		return stresses(w.text, count, line.lang).map((stress, i) => ({
			stress,
			comma: comma && i === count - 1
		}));
	});
}

// ------------------------------------------------------------------------------------ the bar

/** How strong each sixteenth of a bar is, 0..1: 1 on its first beat, 0 between the eighths. */
function strengths(meter: Meter): number[] {
	const pulses = pulsesOf(meter);
	const middle = pulses.length % 2 ? -1 : pulses.length / 2;
	return pulses.flatMap((length, p) =>
		Array.from({ length }, (_, i) => {
			if (i === 0) return p === 0 ? 1 : p === middle ? 0.8 : 0.55;
			return i % 2 ? 0 : 0.25;
		})
	);
}

// ------------------------------------------------------------------------------------ rhythm

/** A line and its place in the section, in quarter notes. */
interface Line {
	start: number;
	/** With the air at its end. */
	room: number;
	notes: Note[];
}

interface Places {
	/** Where each syllable begins, from the line's start. */
	starts: number[];
	/** Where the last one ends. */
	end: number;
}

/** From one syllable to the next, in quarter notes. */
const GAPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

/**
 * Where a line's syllables fall. `usual`: the quarter notes they would have if all were alike.
 * `like`: the starts of a line this one answers to.
 */
function layRhythm(
	syllables: readonly Syllable[],
	{ start, room, breath }: { start: number; room: number; breath: number },
	usual: number,
	bar: readonly number[],
	like: readonly number[] | null,
	roll: (about: number, i: number, at: number) => number
): Places {
	const n = syllables.length;
	const places = Math.max(n, Math.floor((room - breath) / GRID + SAME));
	const strong = (at: number) => bar[mod(Math.round(start / GRID) + at, bar.length)];
	// dotted, leaning on the stressed ones, or even
	const feel = roll(ABOUT.feel, 0, 0);
	const dots = feel < 0.3 ? -0.1 : 0.6;
	const lean = feel > 0.65 ? 0.6 : 0;
	const onPlace = (i: number, at: number) => {
		const { stress } = syllables[i];
		const weight = strong(at);
		const last = i === n - 1;
		return (
			1.7 * stress * (1 - weight) +
			(1 - stress) * weight +
			// a held last note is best heard on a beat
			(last ? 0.6 * (1 - weight) : 0) +
			(like && !like.some((s) => Math.abs(s - at * GRID) < GRID / 2) ? 0.7 : 0) +
			// nor does a line set off between the eighths
			(i === 0 && weight === 0 && usual >= 0.4 ? 0.8 : 0) +
			0.5 * roll(ABOUT.rhythm, i, at)
		);
	};
	const between = (i: number, gap: number) => {
		const { stress, comma } = syllables[i];
		const far = Math.log2(gap / (comma ? 1.7 * usual : usual));
		return (
			1.3 * far * far +
			(far > 0 ? 0.6 * far * (1 - stress) : 0) +
			(gap === 0.25 && usual > 0.4 ? 0.8 : 0) +
			(gap === 0.75 ? dots : 0) -
			(gap >= 1 && stress > 0.8 ? lean : 0)
		);
	};
	// late starts are for a light word before the beat, not for silence
	let cost = Array.from({ length: places }, (_, at) =>
		n === 1 && at * GRID > room / 2
			? Infinity
			: 0.45 * at * GRID + onPlace(0, at) + 0.4 * roll(ABOUT.start, 0, at)
	);
	const from: number[][] = [];
	for (let i = 1; i < n; i++) {
		const next = new Array<number>(places).fill(Infinity);
		const back = new Array<number>(places).fill(-1);
		for (const gap of GAPS) {
			const price = between(i - 1, gap);
			for (let at = Math.round(gap / GRID); at < places; at++) {
				const c = cost[at - Math.round(gap / GRID)] + price;
				if (c < next[at]) [next[at], back[at]] = [c, at - Math.round(gap / GRID)];
			}
		}
		cost = next.map((c, at) => (c === Infinity ? c : c + onPlace(i, at)));
		from.push(back);
	}
	// room to hold the last note
	const held = Math.min(2 * usual, 1);
	const closing = cost.map((c, at) => c + 1.5 * Math.max(0, held - (places - at) * GRID));
	let at = closing.indexOf(Math.min(...closing));
	const starts = [at];
	for (const back of from.toReversed()) starts.unshift((at = back[at]));
	const last = starts[n - 1];
	const longest = Math.max(1, Math.min(2, 3 * usual));
	return {
		starts: starts.map((s) => s * GRID),
		end: Math.min(places, last + Math.round(longest / GRID)) * GRID
	};
}

// ------------------------------------------------------------------------------------ pitch

/** What the voice does from one note to the next, by semitones: the dearer the rarer. */
const LEAPS = [0.75, 0.1, 0, 0.55, 0.7, 1.2, 6, 1.7, 3.5, 3.5, 6, 6, 3.5];

/** The way a line goes, 0..1, by how far into it one is. */
const SHAPES: ((x: number) => number)[] = [
	(x) => Math.sin(Math.PI * Math.min(1, x * 1.1)),
	(x) => x,
	(x) => 1 - x,
	(x) => 0.5 + 0.5 * Math.cos(2 * Math.PI * x),
	(x) => 1 - Math.sin(Math.PI * x)
];

/** Where in its row of lines a tune rises: the third of four is the highest. */
const HEIGHTS = [
	[0, 0.5, 1.5, 0],
	[0, 1, 2, 0.5],
	[0.5, 0, 2, -0.5]
];

/** How a line ends: at home, or on another tone of its chord. */
type Ending = 'home' | 'open';

interface Course {
	/** Where the notes lie, and how strong each place is. */
	notes: readonly { start: number; length: number; strong: number }[];
	chords: readonly (Chord | null)[];
	key: Key;
	range: Range;
	/** The pitch it is drawn to at each note. */
	aim: readonly number[];
	/** The pitches of a line it answers to, at each note; null: it has none there. */
	like: readonly (number | null)[] | null;
	ending: Ending;
	/** The last note before it. */
	before: number | null;
	rap: boolean;
	roll: (about: number, i: number, at: number) => number;
}

function layPitches(c: Course): number[] {
	const { notes, chords, key, range, aim, like, ending, rap, roll } = c;
	const [low, high] = range;
	const tonic = noteClass(key.tonic)!;
	const onNote = notes.map(({ length, strong }, i) => {
		const scale = scaleOver(key, chords[i]);
		const tones = chords[i] ? chordClasses(chords[i]) : null;
		// a section that stops on another chord has its root for a home
		const home = !tones || tones.includes(tonic) ? tonic : tones[0];
		const last = i === notes.length - 1;
		const all: { pitch: number; cost: number }[] = [];
		for (let pitch = low; pitch <= high; pitch++) {
			const pc = mod(pitch, 12);
			if (!scale.includes(pc)) continue;
			const inChord = tones ? tones.includes(pc) : pc === tonic || pc === scale[4];
			let cost = 0.5 * ((pitch - aim[i]) / 3) ** 2 + 1.3 * roll(ABOUT.pitch, i, pitch);
			if (!inChord) cost += (0.3 + 2.6 * strong) * (length >= 1 ? 1.5 : 1);
			// a fourth over a major chord, a semitone above its third, is no note to stay on
			if (!inChord && length >= 1 && tones?.some((t) => mod(pc - t, 12) === 1)) cost += 1.5;
			if (like && like[i] !== null) cost += Math.min(3, 0.6 * Math.abs(pitch - like[i]));
			if (last) {
				if (!inChord) cost += 3;
				if (ending === 'home' && pc !== home) cost += home === tonic ? 5 : 1;
				if (ending === 'open' && pc === tonic) cost += 1;
			}
			all.push({ pitch, cost });
		}
		return all;
	});
	const leap = (from: number, to: number, quick: boolean) => {
		const far = Math.abs(from - to);
		if (rap) return far > 4 ? 12 : 0.6 * far;
		return (LEAPS[far] ?? 12) * (quick && far > 2 ? 1.6 : 1);
	};
	let cost = onNote[0].map(
		// after a breath the voice may go where it likes, within reason
		(o) => o.cost + (c.before === null ? 0 : 0.35 * leap(c.before, o.pitch, false))
	);
	const from: number[][] = [];
	for (let i = 1; i < notes.length; i++) {
		const quick = notes[i - 1].length < 0.5;
		const back: number[] = [];
		cost = onNote[i].map((to, t) => {
			let least = Infinity;
			onNote[i - 1].forEach((f, k) => {
				const sum = cost[k] + leap(f.pitch, to.pitch, quick);
				if (sum < least) [least, back[t]] = [sum, k];
			});
			return least + to.cost;
		});
		from.push(back);
	}
	let at = cost.indexOf(Math.min(...cost));
	const out = [onNote[notes.length - 1][at].pitch];
	for (let i = from.length - 1; i >= 0; i--) out.unshift(onNote[i][(at = from[i][at])].pitch);
	return out;
}

// ------------------------------------------------------------------------------------ a section

/** What a section's lines are sung to, and all that tells whether another's are the same. */
interface Sung {
	section: Section;
	lines: Line[];
	/** The words of each line, for telling a line that comes again. */
	texts: string[];
}

const plain = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

/** Whether two sections have the same chords under them. */
function sameChords(a: Section, b: Section): boolean {
	const [x, y] = [a, b].map((s) => mergeChords(s.chords));
	return (
		x.length === y.length &&
		x.every((c, i) => c.chord === y[i].chord && Math.abs(c.beats - y[i].beats) < SAME)
	);
}

/** Whether the chords under two lines are the same as far as both go. */
function sameUnder(a: Line, b: Line, chords: readonly Section[]): boolean {
	const long = Math.min(a.room, b.room);
	for (let at = 0; at < long - SAME; at += 0.5)
		if (chordAt(chords[0].chords, a.start + at) !== chordAt(chords[1].chords, b.start + at))
			return false;
	return true;
}

/** Which line before it one answers to: the same words, else one as long, two lines back rather than one. */
function pairOf(i: number, texts: readonly string[], counts: readonly number[]): number | null {
	let best: { line: number; score: number } | null = null;
	for (let j = 0; j < i; j++) {
		const off = Math.abs(counts[i] - counts[j]);
		const same = texts[i] === texts[j];
		if (!same && off > Math.max(1, counts[i] * 0.25)) continue;
		const score =
			(same ? 5 : 0) -
			0.5 * off +
			(i - j === 2 ? 1 : 0) -
			(i - j === 1 && counts.length > 2 ? 1 : 0);
		if (score >= -0.5 && (!best || score > best.score)) best = { line: j, score };
	}
	return best && best.line;
}

/** The notes of a tune that is there, by the lines of its section. */
function linesOfTune(section: Section, lyrics: readonly LyricLine[], song: TuneSong): Line[] {
	const fit = fitSection(section, lyrics, song.meter, paceOf(song.tempo, song.style));
	if (!fit) return [];
	const notes = section.melody
		.filter((n) => n.start > -SAME && n.start < fit.room - SAME)
		.sort((a, b) => a.start - b.start);
	return fit.lines.map((l, i) => {
		const end = fit.lines[i + 1]?.start ?? fit.room;
		const own = notes.filter((n) => n.start > l.start - SAME && n.start < end - SAME);
		return { start: l.start, room: end - l.start, notes: own };
	});
}

/**
 * A tune for every section that has words and none of its own, [] for the others. Sections of one
 * kind are sung to one tune, as far as their words and chords allow; where the person has written
 * one of them, the others follow it. The same seed gives the same tunes.
 */
export function guideTunes(song: TuneSong, seed = 1): Note[][] {
	const { meter, tempo, style } = song;
	const voice = voiceOf(style);
	const key = keyOf(song.key);
	const pace = paceOf(tempo, style);
	const bar = strengths(meter);
	const compared = compareLines(song.sections);
	const sung = new Map<SectionKind, Sung>();

	/** The lines of a section that are sung, with their syllables. */
	const wordsOf = (index: number) => {
		const lines = compared.sections[index].lines;
		const aside = lines.every((l) => !l.sung);
		return lines.flatMap((line) => {
			const syllables = syllablesOf(line, aside && line.aside > 0);
			return syllables.length ? [{ line, syllables }] : [];
		});
	};
	// those the person wrote first: a verse before them follows them too
	for (const [i, s] of song.sections.entries()) {
		if (!isSung(s) || !s.melody.length || sung.has(s.kind)) continue;
		const lines = linesOfTune(s, compared.sections[i].lines, song);
		const texts = wordsOf(i).map((l) => plain(l.line.text));
		if (lines.some((l) => l.notes.length)) sung.set(s.kind, { section: s, lines, texts });
	}

	return song.sections.map((section, index) => {
		if (!isSung(section) || section.melody.length) return [];
		const own = wordsOf(index);
		if (!own.length) return [];
		const texts = own.map((l) => plain(l.line.text));
		const syllables = own.map((l) => l.syllables);
		const fit = fitSection(
			section,
			own.map(({ line }, i) => ({ row: line.row, sung: syllables[i].length, aside: 0 })),
			meter,
			pace
		);
		const like = sung.get(section.kind) ?? null;
		const lines = writeSection({
			section,
			syllables,
			texts,
			like: like && like.lines.length === syllables.length ? like : null,
			slots: fit!.lines,
			middle: like ? meanOf(like) : middleOf(section.kind, voice, sung.get('verse') ?? null),
			breath: pace.breath,
			usual: pace.syllable,
			slowest: (0.85 * tempo) / 60,
			voice,
			key,
			bar,
			barBeats: beatsPerBar(meter),
			seed
		});
		if (!like) sung.set(section.kind, { section, lines, texts });
		return lines.flatMap((l) => l.notes);
	});
}

/** Where a section's tune lies: above the verse as that turned out, or as a verse usually lies. */
function middleOf(kind: SectionKind, voice: Voice, verse: Sung | null): number {
	const lift = LIFT[kind] ?? 0;
	if (!lift || !verse) return voice.middle + lift;
	return Math.min(voice.high - 4, Math.max(voice.low + 4, meanOf(verse) + lift));
}

function meanOf({ lines }: Sung): number {
	const notes = lines.flatMap((l) => l.notes);
	return notes.reduce((sum, n) => sum + n.pitch, 0) / notes.length;
}

interface SectionJob {
	section: Section;
	syllables: Syllable[][];
	texts: string[];
	/** A section of its kind that is sung already, with as many lines. */
	like: Sung | null;
	slots: readonly { start: number; room: number; needs: number }[];
	/** The pitch its tune lies around. */
	middle: number;
	/** The air a line's end takes, and the shortest a syllable usually is, in quarter notes. */
	breath: number;
	usual: number;
	/** The longest all of them are on average. */
	slowest: number;
	voice: Voice;
	key: Key;
	bar: readonly number[];
	barBeats: number;
	seed: number;
}

function writeSection(job: SectionJob): Line[] {
	const { section, syllables, texts, like, voice, key, bar, barBeats, seed } = job;
	const counts = syllables.map((s) => s.length);
	const total = section.bars * barBeats;
	// its lines begin where the other's do, if that leaves them room enough
	const same =
		like !== null &&
		like.section.bars === section.bars &&
		job.slots.every((s, i) => s.needs <= like.lines[i].room + SAME);
	if (same && sameWords(like, texts) && sameChords(like.section, section))
		return like.lines.map((l) => ({ ...l, notes: l.notes.map((n) => ({ ...n })) }));
	const kind = SECTION_KINDS.indexOf(section.kind);
	const middle = job.middle + (like ? 0 : chance(seed, ABOUT.height, kind) - 0.5);
	const range = like ? rangeLike(like, voice) : rangeAround(middle, voice);
	const heights = HEIGHTS[Math.floor(chance(seed, ABOUT.height, kind, 1) * HEIGHTS.length)];
	const chords = chordsByBar(section.chords, barBeats);
	const chordOf = (beat: number) => {
		const row = chords[Math.floor(beat / barBeats + SAME)];
		const name = row ? chordAt(row, beat % barBeats) : '';
		return name ? (nearestChord(name)?.chord ?? null) : null;
	};
	const out: Line[] = [];
	/** The line each one goes back to: they share what chance has to say. */
	const roots: number[] = [];

	for (const [i, all] of syllables.entries()) {
		const slot = same ? like.lines[i] : job.slots[i];
		const start = onGrid(slot.start);
		const room = onGrid(Math.min(slot.start + slot.room, total)) - start;
		const line: Line = { start, room: Math.max(0, room), notes: [] };
		out.push(line);
		const pair = like ? null : pairOf(i, texts, counts);
		roots[i] = pair === null ? i : roots[pair];
		if (room < GRID - SAME) continue;
		const root = roots[i];
		const model = like ? like.lines[i] : pair === null ? null : out[pair];
		const final = i === syllables.length - 1;

		const breath = Math.min(job.breath, room / 5);
		// where not even sixteenths are enough the lightest go: somebody has to hurry anyway
		const fitting = Math.max(1, Math.floor((room - breath) / GRID + SAME));
		const own = lightest(all, all.length - fitting);
		const fill = (FILL[section.kind] ?? 0.64) + 0.16 * (chance(seed, ABOUT.fill, kind) - 0.5);
		const usual = Math.max(
			Math.min(job.usual, (room - breath) / own.length),
			Math.min((fill * room) / (own.length + 1), job.slowest)
		);
		const roll = (about: number, n: number, at: number) => chance(seed, about, kind, root, n, at);
		const known =
			model && model.notes.length === own.length && fits(model, line, breath) ? model.notes : null;
		const places: Places = known
			? {
					starts: known.map((n) => n.start - model!.start),
					end: known.at(-1)!.start + known.at(-1)!.length - model!.start
				}
			: layRhythm(
					own,
					{ start, room, breath },
					usual,
					bar,
					model && model.notes.map((n) => n.start - model.start),
					roll
				);
		const spans = places.starts.map((at, n) => {
			const next = places.starts[n + 1] ?? places.end;
			// at a comma the voice lets go
			const air = own[n].comma && next - at >= 1 ? GRID * 2 : 0;
			// a tune the person played need not lie on the grid
			const beat = (known && same ? slot.start : start) + at;
			const length = known ? known[n].length : next - at - air;
			return {
				start: beat,
				length: Math.max(GRID, n === own.length - 1 ? heldTo(beat, length, chordOf) : length),
				strong: bar[mod(Math.round(beat / GRID), bar.length)]
			};
		});
		const under = [like && model ? like.section : section, section];
		const again =
			known !== null &&
			sameUnder(model!, line, under) &&
			// a line that comes again ends the tune all the same
			(!final || like !== null || known.at(-1)!.pitch % 12 === noteClass(key.tonic));
		const follow = spans.map((s) => (model ? pitchNear(model, s.start - start) : null));
		const shape = {
			middle: middle + (final ? heights[3] : heights[i % 4]),
			shape: SHAPES[Math.floor(chance(seed, ABOUT.shape, kind, root) * SHAPES.length)],
			wide: voice.rap ? 0.5 : 5
		};
		const pitches = again
			? known.map((n) => n.pitch)
			: layPitches({
					notes: spans,
					chords: spans.map((s) => chordOf(s.start)),
					key,
					range,
					aim: like ? follow.map((pitch) => pitch ?? middle) : aims(spans, shape),
					like: model && follow,
					ending: final ? 'home' : 'open',
					before: out[i - 1]?.notes.at(-1)?.pitch ?? null,
					rap: voice.rap,
					roll
				});
		line.notes = spans.map((s, n) => ({
			start: s.start,
			length: s.length,
			pitch: pitches[n],
			velocity: s.strong >= 0.5 ? 0.85 : 0.75
		}));
	}
	return out;
}

const sameWords = (a: Sung, texts: readonly string[]) =>
	a.texts.length === texts.length && a.texts.every((t, i) => t === texts[i]);

/** Whether a line's notes have room in another's place. */
const fits = (model: Line, line: Line, breath: number) => {
	const last = model.notes.at(-1)!;
	const long = last.start + last.length - model.start;
	return line.room > model.room - SAME || long <= line.room - breath + SAME;
};

/** The syllables without the lightest `less` of them. */
function lightest(all: readonly Syllable[], less: number): Syllable[] {
	if (less <= 0) return [...all];
	const order = all.map((s, i) => ({ i, stress: s.stress })).sort((a, b) => a.stress - b.stress);
	const out = new Set(order.slice(0, less).map((o) => o.i));
	return all.filter((_, i) => !out.has(i));
}

/** A last note as long as its chord: held over a change it would have to fit the next one too. */
function heldTo(start: number, length: number, chordOf: (beat: number) => Chord | null): number {
	const chord = chordOf(start);
	for (let held = GRID; held < length - SAME; held += GRID)
		if (held >= 0.5 && chordOf(start + held) !== chord && !sameTones(chord, chordOf(start + held)))
			return held;
	return length;
}

const sameTones = (a: Chord | null, b: Chord | null) =>
	a !== null && b !== null && chordTones(a).join() === chordTones(b).join();

type Range = readonly [low: number, high: number];

/** The voice's own, or where the person's verse lies outside of that, as far as there. */
const rangeAround = (middle: number, { low, high }: Voice): Range => [
	Math.min(Math.max(low, Math.ceil(middle - REACH)), Math.floor(middle) - 4),
	Math.max(Math.min(high, Math.floor(middle + REACH)), Math.ceil(middle) + 4)
];

/** That of a tune that is followed and a step more. The person's own may lie outside of any voice. */
function rangeLike({ lines }: Sung, { low, high }: Voice): Range {
	const pitches = lines.flatMap((l) => l.notes.map((n) => n.pitch));
	const [least, most] = [Math.min(...pitches), Math.max(...pitches)];
	return [Math.min(least, Math.max(low, least - 2)), Math.max(most, Math.min(high, most + 2))];
}

/** The pitch a line has at a place, counted from its start. */
function pitchNear({ start, notes }: Line, at: number): number | null {
	const note = notes.findLast((n) => n.start - start <= at + SAME) ?? notes[0];
	return note?.pitch ?? null;
}

function aims(
	notes: readonly { start: number }[],
	{ middle, shape, wide }: { middle: number; shape: (x: number) => number; wide: number }
): number[] {
	const [first, last] = [notes[0].start, notes[notes.length - 1].start];
	return notes.map(
		(n) => middle + wide * (shape((n.start - first) / Math.max(GRID, last - first)) - 0.5)
	);
}
