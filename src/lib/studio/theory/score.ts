// The score the model reads and writes: ABC text of one narrow kind. A head of eight lines, then
// groups of one to four bars, each once for the voice (Vocal, which also carries the chords) and
// once for the instruments' own line (Ins). writeScore() writes it exactly as the model's own
// scores are written; readScore() reads those, and forgives what models and people get wrong,
// saying what and where (check.ts has the codes).
//
// Facts of this ABC that differ from the common standard, from the model's own scores:
// - a chord is named again at every bar line, and a bar that begins without one has none;
// - a sharp, flat or natural holds for its letter in every octave until the bar ends;
// - lengths are 1 2 3 4 6 8 12 16 24 32 48 units, any other is tied together from these, the
//   longest first; the unit is a sixteenth, in x/8 meters a thirty-second.

import {
	beatsPerBar,
	type ChordSpan,
	type Meter,
	type Note,
	type Project,
	type Section,
	type SectionKind
} from '../model';
import type { Problem, ProblemCode } from './check';
import { chordName, nearestChord } from './chords';
import { DEFAULT_KEY, KEYS, keyOf, parseKey, type Key } from './keys';
import { fifthsOf, mod, plainSigns, readNote, spellClass } from './notes';
import { SAME } from './spans';

export interface ScoreSection {
	kind: SectionKind;
	bars: number;
	chords: ChordSpan[];
	/**
	 * What is sung, in quarter notes from the section's start, one note at a time. The last one may
	 * be held over into the next section; one that begins after the end is not written.
	 */
	vocal: Note[];
	/** What an instrument plays by itself, likewise. */
	ins: Note[];
}

export interface Score {
	tempo: number;
	meter: Meter;
	key: string;
	sections: ScoreSection[];
}

export type VoiceId = 'vocal' | 'ins';

export const VOICE_LINES: Record<VoiceId, string> = {
	vocal: 'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"',
	ins: 'V: Ins clef=treble name="Ins Melody" snm="Inst."'
};

/** The lengths a note can be written with, in units. */
export const LENGTHS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48];

/** Bars in a group at most. */
export const GROUP_BARS = 4;

/** More bars than any song has: a text that asks for more (Z999 over and over) is cut here. */
export const MAX_BARS = 1000;

/** The words the model's own scores name sections with. */
export const SECTION_WORDS: Record<SectionKind, string> = {
	intro: 'intro',
	verse: 'verse',
	'pre-chorus': 'pre-chorus',
	chorus: 'chorus',
	'post-chorus': 'post-chorus',
	bridge: 'bridge',
	lead: 'solo',
	interlude: 'interlude',
	outro: 'outro'
};

// ------------------------------------------------------------------------------- from a project

export type SongForm = Pick<Project, 'tempo' | 'meter' | 'key'> & { sections: readonly Section[] };

/** Whether a section is sung: a solo never is, nor is one without words. */
export const isSung = (s: Pick<Section, 'kind' | 'lyrics'>): boolean =>
	s.kind !== 'lead' && s.lyrics.trim() !== '';

/** The whole band: chords, and the tunes that are there. One without words is the instruments'. */
export const bandScore = ({ tempo, meter, key, sections }: SongForm): Score => ({
	tempo,
	meter,
	key,
	sections: sections.map((s) => ({
		kind: s.kind,
		bars: s.bars,
		chords: s.chords,
		vocal: isSung(s) ? s.melody : [],
		ins: isSung(s) ? [] : s.melody
	}))
});

// ------------------------------------------------------------------------------------- writing

/** Any length in the allowed ones, the longest first. */
export function splitLength(units: number): number[] {
	const out: number[] = [];
	for (let left = units; left > 0; left -= out[out.length - 1])
		out.push(LENGTHS.findLast((l) => l <= left)!);
	return out;
}

/** The sign each letter has in a key: { F: 1 } in G. */
function signature(k: Key): Map<string, number> {
	const signs = new Map<string, number>();
	for (const letter of 'CDEFGAB') {
		// A letter is raised when its plain name lies below the seven fifths of the key
		const f = fifthsOf(letter);
		signs.set(letter, f < k.signature - 1 ? 1 : f > k.signature + 5 ? -1 : 0);
	}
	return signs;
}

const MARKS = ['__', '_', '=', '^', '^^'];
/** C4, the C the letters without a mark begin at. */
const MIDDLE_C = 60;
const NATURAL: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A note's letter and octave marks, with a sign where the bar so far has another for the letter. */
function noteText(pitch: number, k: Key, bar: Map<string, number>): string {
	const { letter, alter } = readNote(spellClass(mod(pitch, 12), k.signature))!;
	const octave = (pitch - alter - NATURAL[letter] - MIDDLE_C) / 12;
	const mark = bar.get(letter) === alter ? '' : MARKS[alter + 2];
	bar.set(letter, alter);
	return (
		mark +
		(octave > 0 ? letter.toLowerCase() + "'".repeat(octave - 1) : letter + ','.repeat(-octave))
	);
}

interface Held {
	from: number;
	to: number;
	pitch: number;
	/** Where it really began and ended, before it went to the grid. */
	heard: readonly [start: number, end: number];
}

/** Where another chord begins ('' none), which then holds until the next. */
interface Change {
	from: number;
	name: string;
}

/** The unit of a section of `units` that a note beginning at a beat of it is written at. */
export function unitAt(beat: number, perBeat: number, units: number): number {
	return Math.min(Math.max(Math.round(beat * perBeat), 0), units - 1);
}

/**
 * A section's tune on the grid. It stays in its section, or it would take the place of the next
 * one's own tune: what begins after the end is left out, what began before is heard from the start.
 */
function lay(notes: readonly Note[], start: number, units: number, perBeat: number): Held[] {
	return notes.flatMap((n) => {
		const end = n.start + n.length;
		if ((n.start < 0 && end < SAME) || n.start * perBeat > units - SAME) return [];
		const from = unitAt(n.start, perBeat, units);
		return {
			from: start + from,
			to: start + Math.max(Math.round(end * perBeat), from + 1),
			pitch: Math.min(Math.max(Math.round(n.pitch), 0), 127),
			heard: [n.start * perBeat, end * perBeat]
		};
	});
}

/**
 * Which of two notes on one unit is written: of a chord the higher. Of two that only came close, a
 * grace note or a voice sliding up to its pitch, the longer: that is the tune.
 */
function better(a: Held, b: Held): Held {
	const long = ({ heard: [start, end] }: Held) => end - start;
	const shared = Math.min(a.heard[1], b.heard[1]) - Math.max(a.heard[0], b.heard[0]);
	const [first, second] = [b.pitch - a.pitch, long(b) - long(a)];
	return (shared >= 0.5 ? first || second : second || first) > 0 ? b : a;
}

/** One line of notes on the grid: a new note ends the one before. */
function oneLine(notes: readonly Held[], end: number): Held[] {
	const out: Held[] = [];
	for (const n of [...notes].sort((a, b) => a.from - b.from || a.heard[0] - b.heard[0])) {
		const last = out.at(-1);
		if (last?.from === n.from) out[out.length - 1] = better(last, n);
		else {
			if (last && last.to > n.from) last.to = n.from;
			out.push(n);
		}
	}
	return out.map((n) => ({ ...n, to: Math.min(n.to, end) }));
}

/** Units a score has in a quarter note: 4, or 8 in x/8 meters and where an edge asks for it. */
export function unitsPerBeat(score: Score): number {
	const on = (beat: number, grid: number) => Math.abs(beat * grid - Math.round(beat * grid)) < 1e-3;
	const edges = score.sections.flatMap((s) => {
		let at = 0;
		return [
			...s.chords.map((c) => (at += c.beats)),
			...[...s.vocal, ...s.ins].flatMap((n) => [n.start, n.start + n.length])
		];
	});
	return score.meter.unit === 8 || edges.some((e) => !on(e, 4) && on(e, 8)) ? 8 : 4;
}

/**
 * The score as text. Notes and chords go to the nearest sixteenth, or thirty-second where the meter
 * or a note asks for it; of notes that come to one place there, one is written (checkSections in
 * check.ts finds them beforehand). Without `chords` the model is free in its harmony: such a score
 * belongs with `cot: 'melody'`, one with chords with 'full'.
 */
export function writeScore(score: Score, options: { chords?: boolean } = {}): string {
	const { chords: withChords = true } = options;
	const { meter } = score;
	const k = keyOf(score.key);
	const perBeat = unitsPerBeat(score);
	const bar = beatsPerBar(meter) * perBeat;
	const sections = score.sections.map((s) => ({ ...s, bars: Math.max(0, Math.round(s.bars)) }));
	const end = sections.reduce((sum, s) => sum + s.bars, 0) * bar;

	const voices: Record<VoiceId, Held[]> = { vocal: [], ins: [] };
	const chords: Change[] = [];
	const begin = (from: number, name: string) => {
		// Two that begin on one unit: only the later is heard
		if (chords.at(-1)?.from === from) chords.pop();
		if (chords.at(-1)?.name !== name) chords.push({ from, name });
	};
	let start = 0;
	for (const s of sections) {
		for (const id of ['vocal', 'ins'] as const)
			voices[id].push(...lay(s[id], start, s.bars * bar, perBeat));
		let beat = 0;
		for (const c of withChords ? s.chords : []) {
			const from = start + Math.round(beat * perBeat);
			beat += c.beats;
			if (from >= start + s.bars * bar) break;
			const near = nearestChord(c.chord);
			begin(from, near ? chordName(near.chord) : '');
		}
		const filled = start + Math.round(beat * perBeat);
		start += s.bars * bar;
		if (filled < start) begin(filled, '');
	}
	const lines: Record<VoiceId, string[]> = {
		vocal: writeBars(oneLine(voices.vocal, end), chords, k, bar, end),
		ins: writeBars(oneLine(voices.ins, end), [], k, bar, end)
	};

	const out = [
		'X:1',
		'T:',
		`M:${meter.beats}/${meter.unit}`,
		`L:1/${4 * perBeat}`,
		`Q:1/4=${Math.round(score.tempo)}`,
		VOICE_LINES.vocal,
		VOICE_LINES.ins,
		`K:${k.name}`
	];
	let first = 0;
	for (const s of sections) {
		if (s.bars > 0) out.push(`% ${SECTION_WORDS[s.kind]}`);
		for (let b = 0; b < s.bars; b += GROUP_BARS) {
			const [from, to] = [first + b, first + Math.min(b + GROUP_BARS, s.bars)];
			out.push('V: Vocal', joinBars(lines.vocal.slice(from, to)));
			out.push('V: Ins', joinBars(lines.ins.slice(from, to)));
		}
		first += s.bars;
	}
	return out.join('\n') + '\n';
}

/** One voice as text, bar by bar; '' is a bar of rest without a chord. */
function writeBars(
	notes: readonly Held[],
	chords: readonly Change[],
	k: Key,
	bar: number,
	end: number
): string[] {
	const out: string[] = [];
	let n = 0;
	let c = -1;
	for (let start = 0; start < end; start += bar) {
		const signs = signature(k);
		let text = '';
		let silent = true;
		for (let at = start; at < start + bar;) {
			while (n < notes.length && notes[n].to <= at) n++;
			while (c + 1 < chords.length && chords[c + 1].from <= at) c++;
			const note = notes[n] && notes[n].from <= at ? notes[n] : null;
			const chord = chords[c]?.name ?? '';
			// Where a chord only ends there is nothing to write, so nothing is split for it
			const change = chords[c + 1]?.name === '' ? chords[c + 2] : chords[c + 1];
			const to = Math.min(start + bar, note?.to ?? notes[n]?.from ?? end, change?.from ?? end);
			if (chord && (at === start || at === chords[c].from)) text += `"${chord}"`;
			if (note || chord) silent = false;
			const lengths = splitLength(to - at);
			lengths.forEach((length, i) => {
				const tied = note && (i < lengths.length - 1 || note.to > to);
				text +=
					(note ? noteText(note.pitch, k, signs) : 'z') +
					(length > 1 ? length : '') +
					(tied ? '-' : '');
			});
			at = to;
		}
		out.push(silent ? '' : text);
	}
	return out;
}

/** Bars on one line, each run of silent ones as one rest: Z3|. */
function joinBars(bars: readonly string[]): string {
	let out = '';
	for (let i = 0; i < bars.length;) {
		if (bars[i]) {
			out += bars[i++] + '|';
			continue;
		}
		const from = i;
		while (i < bars.length && !bars[i]) i++;
		out += `Z${i - from > 1 ? i - from : ''}|`;
	}
	return out;
}

// ------------------------------------------------------------------------------------- reading

export interface ReadSection extends ScoreSection {
	/** The word the score names it with; '' for music before the first name. */
	label: string;
	/** Where it starts, in bars of the song, from 0. */
	firstBar: number;
}

export interface ReadScore extends Score {
	/** Their chords cut at the bar lines: a span is never longer than a bar. */
	sections: ReadSection[];
	/** Whether chords are named: `cot: 'full'`, else 'melody'. */
	hasChords: boolean;
	/**
	 * Where the key or the meter changes, by bar from 0. A project has one of each: notes and chords
	 * keep their pitch, and a bar of another meter takes as many whole bars as it needs.
	 */
	changes: { bar: number; key?: string; meter?: Meter }[];
	problems: Problem[];
}

/** Other words for the parts of a song. */
const KIND_OF_WORD: readonly (readonly [RegExp, SectionKind])[] = [
	[/^pre.?(chorus|hook)|^build/, 'pre-chorus'],
	[/^post.?chorus|^drop/, 'post-chorus'],
	[/chorus|refrain|hook/, 'chorus'],
	[/verse|^rap/, 'verse'],
	[/bridge|middle/, 'bridge'],
	[/solo|lead/, 'lead'],
	[/^intro|^opening/, 'intro'],
	[/outro|coda|ending|^end$|fade/, 'outro'],
	[/inter|instrumental|break|silence|theme/, 'interlude']
];

/**
 * "Verse 2" → verse. null: no part of a song we know. Of two parts in one ("verse and pre-chorus"
 * is a name the model has) the first counts, an intro only when nothing else is in it.
 */
export function sectionKind(label: string): SectionKind | null {
	const parts = label
		.toLowerCase()
		.replace(/[[\]]/g, '')
		.split(/\s+and\s+|[&+/,]/)
		.map((part) => part.trim());
	const kinds = parts.flatMap((p) => KIND_OF_WORD.find(([pattern]) => pattern.test(p))?.[1] ?? []);
	return kinds.find((kind) => kind !== 'intro') ?? kinds[0] ?? null;
}

/** "3/4", "C": the meter, in quarters and eighths, and how many quarters its bar really has. */
export function parseMeter(text: string): { meter: Meter; beats: number } | null {
	const t = text.trim();
	if (t === 'C' || t === 'C|') return { meter: { beats: 4, unit: 4 }, beats: 4 };
	const m = /^(\d{1,2})\/(1|2|4|8|16)$/.exec(t);
	if (!m || Number(m[1]) === 0) return null;
	const [n, d] = [Number(m[1]), Number(m[2])];
	const beats = (n * 4) / d;
	if (d === 4 || d === 8) return { meter: { beats: n, unit: d }, beats };
	return d < 4
		? { meter: { beats, unit: 4 }, beats }
		: { meter: { beats: Math.max(1, Math.round(n / 2)), unit: 8 }, beats };
}

/** Church modes as the major key with the same signature: D dorian has C's. */
const MODES: Record<string, number> = {
	ion: 0,
	mix: -1,
	dor: -2,
	aeo: -3,
	phr: -4,
	loc: -5,
	lyd: 1
};

function readKey(text: string): { key: Key; exact: boolean } {
	const word = text.trim().split(/\s+(?=clef|name|transpose)/)[0];
	const key = parseKey(word);
	if (key) return { key, exact: key.name === word };
	const m = /^([A-G][#b]?)\s*(ion|mix|dor|aeo|phr|loc|lyd)/i.exec(plainSigns(word));
	const f = m ? fifthsOf(m[1]) + MODES[m[2].toLowerCase()] : NaN;
	return {
		key: KEYS.find((k) => k.mode === 'major' && k.signature === f) ?? DEFAULT_KEY,
		exact: false
	};
}

/** A note as read: in bars and quarter notes into them, since a bar may turn out padded. */
interface ReadNote {
	from: [bar: number, beat: number];
	to: [bar: number, beat: number];
	pitch: number;
}

interface ReadBar {
	beats: number;
	chords: { at: number; name: string }[];
}

interface Voice {
	id: VoiceId;
	key: Key;
	/** Quarter notes a bar. */
	beats: number;
	bars: ReadBar[];
	notes: ReadNote[];
	/** A note with a tie, waiting for the one it goes on in. */
	tie: { note: ReadNote; letter: string } | null;
}

const CHORD_START =
	/^[A-G][#b]?(?:maj7|m\(maj7\)|m7b5|m7|m6|m|dim7|dim|aug|7sus4|sus[24]|7|6)?(?:\/[A-G][#b]?)?/;

/**
 * The first line that can hold music: the one after the head's K:, whatever words stand before or
 * in the head. 0 when no K: comes before the music.
 */
function musicFrom(lines: readonly string[]): number {
	const x = lines.findIndex((l) => /^X:/.test(l));
	const find = (is: (l: string) => boolean) => lines.findIndex((l, i) => i > x && is(l));
	const key = find((l) => /^K:/.test(l));
	const music = find((l) => l.includes('|') && !/^(?:[A-Zw]:|\s*%)/.test(l));
	return key >= 0 && (music < 0 || key < music) ? key + 1 : 0;
}

/** A line of words, not of music: a title, the fence around a pasted text, a remark. */
function isProse(line: string): boolean {
	if (/^\s*(```|~~~)/.test(line)) return true;
	if (line.includes('|')) return false;
	const bare = line.replace(/"[^"]*"?|\[[A-Za-z]:[^\]]*\]|![^!]*!|%.*/g, '');
	return /[h-wyH-WY]/.test(bare);
}

/**
 * Any score, as well as it can be read: `problems` says what was not as it should be, and what it
 * was taken for. Nothing throws.
 */
export function readScore(text: string): ReadScore {
	const problems: Problem[] = [];
	const lines = text.replace(/^\ufeff/, '').split(/\r?\n/);
	/**
	 * Whether it is a score of the model's kind: it has the two voices by their names, and a chord
	 * at every bar. Elsewhere voices are called anything and a chord holds until the next.
	 */
	const native = lines.some((l) => /^V:\s*(Vocal|Ins\b)/.test(l));
	const firstMusic = musicFrom(lines);

	let line = 0;
	let column = 0;
	/** Where in its line the part begins that is being read: a line can hold two that were joined. */
	let shift = 0;
	let voice: Voice;
	const report = (code: ProblemCode, params: Problem['params'] = {}, inMusic = true) => {
		const where = inMusic && voice ? { voice: voice.id, bar: voice.bars.length } : {};
		problems.push({ code, line: line + 1, column: shift + column + 1, ...where, params });
	};

	let meter: Meter = { beats: 4, unit: 4 };
	let songKey: Key | null = null;
	let tempo = 0;
	/** Quarter notes in one unit. */
	let unit = 1 / 4;
	let inHead = true;
	const fields = new Set<string>();
	const newVoice = (id: VoiceId): Voice => ({
		id,
		key: DEFAULT_KEY,
		beats: 4,
		bars: [],
		notes: [],
		tie: null
	});
	const voices: Record<VoiceId, Voice> = { vocal: newVoice('vocal'), ins: newVoice('ins') };
	const both = [voices.vocal, voices.ins];
	voice = voices.vocal;
	const names: string[] = [];
	const changes: ReadScore['changes'] = [];
	const starts: Start[] = [];
	/** Bars before the present group, and the last line that held music. */
	let groupAt = 0;
	let musicLine = 0;
	/** Set when MAX_BARS was reached. */
	let full = false;

	/** The voice a V: line names: the two by their names, others in the order they turn up. */
	const voiceNamed = (body: string): Voice => {
		const name = body.trim().split(/\s/)[0];
		const known = /^voc/i.test(name) ? voices.vocal : /^ins/i.test(name) ? voices.ins : null;
		if (known) {
			const expected = `V: ${known === voices.vocal ? 'Vocal' : 'Ins'}`;
			if (native && !inHead && `V:${body}` !== expected) report('head', { expected }, false);
			return known;
		}
		if (native) {
			// A slip of the pen: the voice whose turn it is
			const turn =
				voice === voices.vocal && voice.bars.length > groupAt ? voices.ins : voices.vocal;
			report('voice-unknown', { name, voice: turn.id }, false);
			return turn;
		}
		const key = name.toLowerCase();
		if (!names.includes(key)) names.push(key);
		if (names.indexOf(key) > 1) report('voice-unknown', { name, voice: 'ins' }, false);
		return names.indexOf(key) === 0 ? voices.vocal : voices.ins;
	};

	/** Both voices to the same number of bars, where a group or a section begins and at the end. */
	const align = () => {
		const [vocal, ins] = both.map((v) => v.bars.length);
		const here = [line, shift, column];
		[line, shift, column] = [musicLine, 0, 0];
		// Another kind of score with one voice alone lacks nothing we need
		if (vocal !== ins && (native || (vocal && ins)))
			report('bar-count', { vocal: vocal - groupAt, ins: ins - groupAt }, false);
		else if (vocal > groupAt && voices.vocal.beats !== voices.ins.beats && ins)
			report('voices-differ', { field: 'M' }, false);
		else if (vocal > groupAt && voices.vocal.key !== voices.ins.key && ins)
			report('voices-differ', { field: 'K' }, false);
		[line, shift, column] = here;
		const most = Math.max(vocal, ins);
		for (const v of both) {
			const other = v === voices.vocal ? voices.ins : voices.vocal;
			while (v.bars.length < most) {
				v.tie = null;
				v.bars.push({ beats: other.bars[v.bars.length].beats, chords: [] });
			}
		}
		groupAt = most;
	};

	const change = (what: { key?: string; meter?: Meter }) => {
		const bar = voice.bars.length;
		const same = changes.find((x) => x.bar === bar);
		if (same) Object.assign(same, what);
		else changes.push({ bar, ...what });
	};

	const field = (name: string, body: string) => {
		const of = inHead ? both : [voice];
		fields.add(name);
		if (name === 'K') {
			const { key, exact } = readKey(body);
			if (!exact) report('key-unknown', { key: body.trim(), nearest: key.name }, !inHead);
			songKey ??= key;
			if (!inHead && voice.key !== key) change({ key: key.name });
			for (const v of of) v.key = key;
		} else if (name === 'M') {
			const m = parseMeter(body);
			if (!m) return report('field-bad', { field: 'M', value: body.trim() }, !inHead);
			if (inHead) meter = m.meter;
			else if (voice.beats !== m.beats) change({ meter: m.meter });
			for (const v of of) v.beats = m.beats;
		} else if (name === 'L') {
			const m = /^\s*1\/(\d+)\s*$/.exec(body);
			if (m && Number(m[1])) unit = 4 / Number(m[1]);
			else report('field-bad', { field: 'L', value: body.trim() }, !inHead);
		} else if (name === 'Q') {
			const m = /(?:(\d+)\/(\d+)\s*=\s*)?(\d+(?:\.\d+)?)\s*(?:"[^"]*")?\s*$/.exec(body);
			const bpm = m && Number(m[3]) * (m[1] ? (4 * Number(m[1])) / Number(m[2]) : 1);
			if (!bpm || !Number.isFinite(bpm))
				report('field-bad', { field: 'Q', value: body.trim() }, !inHead);
			else if (!tempo) tempo = Math.round(bpm);
		}
	};

	/** Begins a section where the score is now. */
	const begin = (label: string) => {
		align();
		starts.push({ label, bar: groupAt, line });
	};

	/** Reads a line of music, up to a comment on it: that is returned. */
	const music = (body: string): string => {
		const v = voice;
		const firstBar = v.bars.length;
		let signs = signature(v.key);
		let at = 0;
		let chords: ReadBar['chords'] = [];
		let used = false;

		const endBar = () => {
			// In units, as the person counts them; thirds of one don't come out even
			const [has, wants] = [at / unit, v.beats / unit].map((n) => Math.round(n * 100) / 100);
			if (at < v.beats - SAME) report('bar-short', { has, wants });
			else if (at > v.beats + SAME) report('bar-long', { has, wants });
			// What is past the bar's end is cut; its notes are the last ones of the list
			const bar = v.bars.length;
			for (let n = v.notes.length - 1; n >= 0 && v.notes[n].to[0] === bar; n--) {
				const { from, to } = v.notes[n];
				to[1] = Math.min(to[1], v.beats);
				if (from[0] === bar && from[1] > v.beats - SAME) v.notes.pop();
			}
			v.bars.push({ beats: v.beats, chords: chords.filter((c) => c.at < v.beats - SAME) });
			signs = signature(v.key);
			at = 0;
			chords = [];
			used = false;
		};
		const tooLong = () => {
			if (!full) report('too-long', { most: MAX_BARS });
			full = true;
			v.tie = null;
		};
		const lengthOf = (n: string, slashes: string, d: string): number => {
			const units = (n ? Number(n) : 1) / (d ? Number(d) || 1 : 2 ** slashes.length);
			if (!LENGTHS.includes(units)) report('length', { length: n + slashes + d });
			return units * unit;
		};

		let i = 0;
		const next = (pattern: RegExp) => {
			const m = pattern.exec(body.slice(i));
			if (m) i += m[0].length;
			return m;
		};
		while (i < body.length) {
			column = i;
			let m: RegExpExecArray | null;
			if (next(/^\s+/)) continue;
			if (body[i] === '%') break;
			if (v.bars.length >= MAX_BARS) {
				tooLong();
				return '';
			}
			if (body[i] === '"') {
				const end = body.indexOf('"', i + 1);
				const inside = end < 0 ? null : body.slice(i + 1, end);
				let name = inside;
				if (inside === null || inside.includes('|')) {
					// A quote that was never closed: the chord is what looks like one, the rest is notes
					name = CHORD_START.exec(body.slice(i + 1))?.[0] ?? '';
					report('quote-open', { chord: name });
					i += 1 + name.length;
				} else i = end + 1;
				// ABC keeps words over the notes in quotes too: "^slowly"
				if (!name || /^[\^_<>@]/.test(name)) {
					if (inside === name) report('token', { found: `"${name}"` });
					continue;
				}
				const near = nearestChord(name);
				if (!near) report('chord-unknown', { chord: name });
				else {
					const own = chordName(near.chord);
					if (own !== name) report('chord-unknown', { chord: name, nearest: own });
					if (v.id === 'ins') report('chord-in-ins', { chord: name });
					chords = chords.filter((c) => c.at < at - SAME);
					chords.push({ at, name: own });
				}
			} else if ((m = next(/^\[([A-Za-z]):([^\]]*)\]/))) {
				field(m[1], m[2]);
				if (m[1] === 'K') signs = signature(v.key);
			} else if ((m = next(/^(\^\^|__|\^|_|=)?([A-Ga-g])([,']*)(\d*)(\/*)(\d*)(-?)/))) {
				const [, mark, name, marks, n, slashes, d, tied] = m;
				const letter = name.toUpperCase();
				if (mark) signs.set(letter, MARKS.indexOf(mark) - 2);
				const octave =
					(name === letter ? 0 : 1) + marks.split("'").length - marks.split(',').length;
				let pitch = MIDDLE_C + 12 * octave + NATURAL[letter] + signs.get(letter)!;
				const length = lengthOf(n, slashes, d);
				const bar = v.bars.length;
				const here = letter + octave;
				const goesOn = v.tie;
				v.tie = null;
				if (goesOn && !mark && goesOn.letter === here && goesOn.note.pitch !== pitch) {
					// "^c4-|c4": the tie carries the sign over the bar line
					pitch = goesOn.note.pitch;
				}
				let note: ReadNote;
				if (goesOn?.note.pitch === pitch) {
					note = goesOn.note;
					note.to = [bar, at + length];
				} else {
					if (goesOn) report('tie-pitch');
					note = { from: [bar, at], to: [bar, at + length], pitch };
					if (pitch >= 0 && pitch <= 127) v.notes.push(note);
					else report('pitch', { pitch });
				}
				if (tied) v.tie = { note, letter: here };
				at += length;
				used = true;
			} else if ((m = next(/^[zx](\d*)(\/*)(\d*)(-?)/))) {
				if (v.tie || m[4]) report('tie-rest');
				v.tie = null;
				at += lengthOf(m[1], m[2], m[3]);
				used = true;
			} else if ((m = next(/^[ZX](\d*)/))) {
				if (used) endBar();
				if (v.tie) report('tie-rest');
				v.tie = null;
				// A chord before it stands over all of its bars
				const over = chords.map((c) => ({ ...c, at: 0 }));
				chords = [];
				const [asked, room] = [Number(m[1] || 1), MAX_BARS - v.bars.length];
				for (let n = Math.min(asked, room); n > 0; n--)
					v.bars.push({ beats: v.beats, chords: over });
				if (asked > room) tooLong();
				next(/^\s*\|/);
			} else if ((m = next(/^(?:\|\]|\[\||:*\|+:*|::)/))) {
				if (m[0] !== '|' || !used) report('barline', { found: m[0] });
				if (used) endBar();
			} else {
				m = next(/^[^\s"|A-Ga-gzxZX[]+|^./)!;
				report('token', { found: m[0] });
			}
		}
		column = Math.max(i - 1, 0);
		if (!/\|\]?$/.test(body.slice(0, i).trimEnd())) report('line-end');
		if (used) endBar();
		const count = v.bars.length - firstBar;
		if (count > GROUP_BARS) report('group-long', { bars: count, most: GROUP_BARS });
		return body.slice(i);
	};

	/** Reads on in a line where another should have begun. */
	const goOn = (body: string, rest: string) => {
		column = body.length - rest.length;
		report('line-joined', { found: rest });
		shift += column;
		readLine(rest);
	};

	const readLine = (body: string) => {
		column = 0;
		if (!body.trim()) return;
		const comment = /^\s*%\s*(.*)$/.exec(body);
		const header = /^([A-Zw]):(.*)$/.exec(body);
		if (comment) {
			if (inHead && !fields.size) return;
			// "%" alone and "%%MIDI" name no section
			if (!/^[^%]/.test(comment[1])) return report('token', { found: body.trim() }, false);
			const joined = native ? /^(.+?)\s*(V:.*)$/.exec(comment[1]) : null;
			begin(joined ? joined[1] : comment[1]);
			if (joined) goOn(body, joined[2]);
		} else if (header) {
			const [, name, value] = header;
			if (name === 'V') {
				const named = voiceNamed(value);
				if (inHead && !fields.has('K')) return;
				// A voice that comes round again begins a new group
				if (named.bars.length > groupAt) align();
				voice = named;
			} else field(name, value);
			if (name === 'K') inHead = false;
		} else if (line < firstMusic || isProse(body)) {
			report('token', { found: body.trim() }, false);
		} else {
			inHead = false;
			musicLine = line;
			// "[V:1] …": a voice named on its own line of music
			const own = /^\s*\[V:([^\]]*)\]/.exec(body);
			if (own) {
				voice = voiceNamed(own[1]);
				if (voice.bars.length > groupAt) align();
			}
			const rest = music(own ? ' '.repeat(own[0].length) + body.slice(own[0].length) : body);
			if (!rest) return;
			// After the last voice of a group it is the next section's name, elsewhere a remark
			if (native && voice === voices.ins && sectionKind(rest.replace(/^%+\s*/, '')))
				return goOn(body, rest);
			column = body.length - rest.length;
			report('token', { found: rest });
		}
	};

	for (; line < lines.length; line++) {
		shift = 0;
		readLine(lines[line].trimEnd());
	}
	line = Math.max(lines.length - 1, 0);
	column = 0;
	shift = 0;
	align();
	for (const v of both) if (v.tie) report('tie-open', { voice: v.id }, false);
	for (const name of ['M', 'L', 'Q', 'K'])
		if (!fields.has(name)) report('field-missing', { field: name }, false);
	if (!voices.vocal.bars.length) report('no-music', {}, false);

	const { sections, hasChords, places } = inSections(voices, starts, meter, native);
	for (const { label, line: at } of starts)
		if (label && !sectionKind(label))
			problems.push({ code: 'section-unknown', line: at + 1, column: 1, params: { label } });

	problems.sort((a, b) => a.line - b.line || a.column - b.column);
	return {
		tempo: tempo || 120,
		meter,
		key: keyName(songKey),
		sections,
		hasChords,
		changes: changes.map((c) => ({ ...c, bar: places[c.bar] ?? c.bar })),
		problems
	};
}

const keyName = (k: Key | null) => (k ?? DEFAULT_KEY).name;

interface Start {
	label: string;
	/** Bar of the score its music begins at. */
	bar: number;
	line: number;
}

/** The bars of both voices, told apart by section and laid on whole bars of the song's meter. */
function inSections(
	{ vocal, ins }: Record<VoiceId, Voice>,
	starts: readonly Start[],
	meter: Meter,
	native: boolean
): { sections: ReadSection[]; hasChords: boolean; places: number[] } {
	const barBeats = beatsPerBar(meter);
	/** Where each bar of the score begins, in bars of the song. */
	const places = [0];
	for (const b of vocal.bars)
		places.push(places[places.length - 1] + Math.max(1, Math.ceil(b.beats / barBeats - SAME)));
	const place = ([bar, beat]: [number, number]) => places[bar] * barBeats + beat;

	// Chords that stand in the wrong voice are still the song's
	const chordBars = vocal.bars.some((b) => b.chords.length) ? vocal.bars : ins.bars;
	const count = vocal.bars.length;
	// Of two names at one place the later counts; one after the last bar names nothing
	const named = starts.filter((s, i) => s.bar < count && s.bar !== starts[i + 1]?.bar);
	if (count && named[0]?.bar !== 0) named.unshift({ label: '', bar: 0, line: 0 });

	let holding = '';
	const chordsOf = (from: number, to: number): ChordSpan[] => {
		const out: ChordSpan[] = [];
		const add = (chord: string, beats: number) => {
			if (beats > SAME) out.push({ chord, beats });
		};
		for (let b = from; b < to; b++) {
			const long = (places[b + 1] - places[b]) * barBeats;
			const own = chordBars[b].chords;
			if (native) holding = '';
			add(holding, own[0]?.at ?? long);
			own.forEach((c, j) => add(c.name, (own[j + 1]?.at ?? long) - c.at));
			holding = own.at(-1)?.name ?? holding;
		}
		return out;
	};
	const notesOf = (v: Voice, from: number, to: number): Note[] =>
		v.notes
			.filter((n) => n.from[0] >= from && n.from[0] < to)
			.map((n) => ({
				start: place(n.from) - places[from] * barBeats,
				length: place(n.to) - place(n.from),
				pitch: n.pitch,
				velocity: 0.8
			}));

	const sections = named.map(({ label, bar }, i): ReadSection => {
		const to = named[i + 1]?.bar ?? count;
		return {
			label,
			kind: sectionKind(label) ?? 'verse',
			firstBar: places[bar],
			bars: places[to] - places[bar],
			chords: chordsOf(bar, to),
			vocal: notesOf(vocal, bar, to),
			ins: notesOf(ins, bar, to)
		};
	});
	return { sections, hasChords: chordBars.some((b) => b.chords.length), places };
}
