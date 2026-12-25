// The thirty keys a score can have, their chords, and chords as roman numerals.
//
// Numerals count from the major scale on the key's first note, in minor keys too: the chords of A
// minor are i ii° bIII iv v bVI bVII. So a numeral means one thing whatever the mode. Capitals are
// major, small letters minor; an arabic number after a slash is the degree in the bass (I/3), a
// numeral after it the chord another one leads to (V7/vi).

import { chordClasses, chordName, parseChord, spellBass, type Quality } from './chords';
import { fifthsOf, mod, noteAt, noteClass, plainNoteAt, plainSigns, spellClass } from './notes';

export type Mode = 'major' | 'minor';

export interface Key {
	/** As a score's K: line has it: "Bb", "F#m". */
	name: string;
	tonic: string;
	mode: Mode;
	/** Sharps of its signature, or minus its flats. */
	signature: number;
}

function key(tonic: string, mode: Mode): Key {
	return {
		name: tonic + (mode === 'minor' ? 'm' : ''),
		tonic,
		mode,
		signature: fifthsOf(tonic) - (mode === 'minor' ? 3 : 0)
	};
}

/** All thirty, major then minor, each from seven flats to seven sharps. */
export const KEYS: readonly Key[] = (['major', 'minor'] as const).flatMap((mode) =>
	Array.from({ length: 15 }, (_, i) => key(noteAt(i - 7 + (mode === 'minor' ? 3 : 0)), mode))
);

const BY_NAME = new Map(KEYS.map((k) => [k.name, k]));

/** The twelve of a mode from C up, by the name with fewer signs (sharps for F# and D#m). */
export function commonKeys(mode: Mode): Key[] {
	return Array.from({ length: 12 }, (_, pc) => keyAt(pc, mode));
}

/** The key on a pitch class; of two names the one with fewer signs, or `like` another key's. */
function keyAt(pitchClass: number, mode: Mode, like = 1): Key {
	const all = KEYS.filter((k) => k.mode === mode && noteClass(k.tonic) === mod(pitchClass, 12));
	const cost = (k: Key) =>
		Math.abs(k.signature) - (Math.sign(k.signature) === Math.sign(like) ? 0.5 : 0);
	return all.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

export function isKeyName(name: string): boolean {
	return BY_NAME.has(name);
}

/** The words for a mode, whatever their capitals; only of m and M the size tells minor from major. */
function readMode(word: string): Mode | null {
	if (word === 'm' || /^(min|minor|moll)$/i.test(word)) return 'minor';
	return word === 'M' || /^(maj|major|dur|)$/i.test(word) ? 'major' : null;
}

/** A key by name, also "A Minor", "bbm" or "D# major" (which a score calls Eb). null: none. */
export function parseKey(text: string): Key | null {
	const exact = BY_NAME.get(text);
	if (exact) return exact;
	const m = /^([A-Ha-h])([#b]?)\s*([A-Za-z]*)$/.exec(plainSigns(text.trim()));
	const mode = m && readMode(m[3]);
	if (!m || !mode) return null;
	const tonic = m[1].toUpperCase().replace('H', 'B') + m[2];
	return (
		BY_NAME.get(tonic + (mode === 'minor' ? 'm' : '')) ??
		keyAt(noteClass(tonic)!, mode, tonic.endsWith('b') ? -1 : 1)
	);
}

/** The key a score is taken for when its own can't be read. */
export const DEFAULT_KEY = BY_NAME.get('C')!;

/** A project's key; one that can't be read is C. */
export const keyOf = (name: string): Key => parseKey(name) ?? DEFAULT_KEY;

/** Major to its minor and back, same signature: C and Am. */
export function relativeKey(k: Key): Key {
	return k.mode === 'major'
		? key(noteAt(fifthsOf(k.tonic) + 3), 'minor')
		: key(noteAt(fifthsOf(k.tonic) - 3), 'major');
}

export function transposeKey(k: Key, semitones: number): Key {
	return mod(semitones, 12) === 0 ? k : keyAt(noteClass(k.tonic)! + semitones, k.mode, k.signature);
}

/** The seven notes of its scale (the natural one in minor), from its first. */
export function scaleNotes(k: Key): string[] {
	const steps = k.mode === 'major' ? [0, 2, 4, -1, 1, 3, 5] : [0, 2, -3, -1, 1, -4, -2];
	return steps.map((s) => noteAt(fifthsOf(k.tonic) + s));
}

export function scaleClasses(k: Key): number[] {
	return scaleNotes(k).map((n) => noteClass(n)!);
}

// -------------------------------------------------------------------------------- roman numerals

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
/** The degree and the sign each of the twelve steps above a key's first note goes by. */
const FLAT_STEPS = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];
/** Diminished chords lead up a semitone and are named from below: #iv°, not bv°. */
const SHARP_STEPS = ['1', '#1', '2', '#2', '3', '4', '#4', '5', '#5', '6', 'b7', '7'];

const isDiminished = (q: Quality) => q === 'dim' || q === 'dim7' || q === 'm7b5';

/** What follows the numeral, and whether that is written small. */
const MARKS: Record<Quality, readonly [boolean, string]> = {
	'': [false, ''],
	m: [true, ''],
	dim: [true, '°'],
	aug: [false, '+'],
	'7': [false, '7'],
	maj7: [false, 'maj7'],
	m7: [true, '7'],
	dim7: [true, '°7'],
	m7b5: [true, 'ø7'],
	sus4: [false, 'sus4'],
	sus2: [false, 'sus2'],
	'6': [false, '6'],
	m6: [true, '6'],
	'7sus4': [false, '7sus4'],
	'm(maj7)': [true, '(maj7)']
};

/** "b3" as fifths above the key's first note, for its name, … */
function degreeFifths(degree: string): number {
	const signs = degree.slice(0, -1);
	return fifthsOf('CDEFGAB'[Number(degree.slice(-1)) - 1]) + (signs === 'b' ? -7 : signs ? 7 : 0);
}

/** … and as semitones. */
function degreeSteps(degree: string): number {
	return mod(degreeFifths(degree) * 7, 12);
}

/**
 * The note a number of semitones above the key's first, as the key's chords are named: bIII of C is
 * Eb. White keys keep their plain names unless the key itself has them otherwise (E# in F#).
 */
function nameDegree(k: Key, degree: string): string {
	const name = plainNoteAt(fifthsOf(k.tonic) + degreeFifths(degree));
	const f = fifthsOf(name);
	const inKey = f >= k.signature - 1 && f <= k.signature + 5;
	return !inKey && /^(E#|B#|Fb|Cb)$/.test(name) ? noteAt(f > 0 ? f - 12 : f + 12) : name;
}

/** "bVII7", "iiø7", "I/3" for a chord in a key; null for what is no chord. */
export function romanOf(name: string, k: Key): string | null {
	const c = parseChord(name);
	if (!c) return null;
	const above = (n: string) => mod(noteClass(n)! - noteClass(k.tonic)!, 12);
	const degree = (isDiminished(c.quality) ? SHARP_STEPS : FLAT_STEPS)[above(c.root)];
	const [small, mark] = MARKS[c.quality];
	const numeral = NUMERALS[Number(degree.slice(-1)) - 1];
	return (
		degree.slice(0, -1) +
		(small ? numeral.toLowerCase() : numeral) +
		mark +
		(c.bass ? `/${FLAT_STEPS[above(c.bass)]}` : '')
	);
}

const ROMAN = /^([#b]?)(VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i)([^/]*)(?:\/(.+))?$/;

/** The chord a numeral stands for in a key: "bVII", "V7/vi", "I/3". null: not a numeral. */
export function fromRoman(roman: string, k: Key): string | null {
	const m = ROMAN.exec(plainSigns(roman).replace(/º/g, '°'));
	if (!m) return null;
	const [, sign, numeral, mark, under] = m;
	const small = numeral === numeral.toLowerCase();
	const entry = Object.entries(MARKS).find(([, [s, t]]) => s === small && t === mark);
	if (!entry) return null;
	const quality = entry[0] as Quality;
	const degree = sign + (NUMERALS.indexOf(numeral.toUpperCase()) + 1);

	let root = nameDegree(k, degree);
	let bass: string | null = null;
	if (under && /^[#b]?[1-7]$/.test(under)) {
		bass = spellBass(root, quality, nameDegree(k, under));
	} else if (under) {
		const target = ROMAN.exec(plainSigns(under));
		if (!target || target[4]) return null;
		const steps =
			degreeSteps(degree) +
			degreeSteps(target[1] + (NUMERALS.indexOf(target[2].toUpperCase()) + 1));
		root = nameDegree(k, (isDiminished(quality) ? SHARP_STEPS : FLAT_STEPS)[mod(steps, 12)]);
	}
	if (bass && noteClass(bass) === noteClass(root)) bass = null;
	return chordName({ root, quality, bass });
}

/** The same chord with its best name in a key: D# in C is Eb. What is no chord stays as it is. */
export function respellChord(name: string, k: Key): string {
	const roman = romanOf(name, k);
	return roman === null ? name : fromRoman(roman, k)!;
}

/** The chord that does in one key what this one does in another. '' stays ''. */
export function transposeChord(name: string, from: Key, to: Key): string {
	const roman = romanOf(name, from);
	return roman === null ? name : fromRoman(roman, to)!;
}

export interface KeyChord {
	chord: string;
	roman: string;
}

const DIATONIC: Record<Mode, readonly [triads: string, sevenths: string]> = {
	major: ['I ii iii IV V vi vii°', 'Imaj7 ii7 iii7 IVmaj7 V7 vi7 viiø7'],
	minor: ['i ii° bIII iv v bVI bVII', 'i7 iiø7 bIIImaj7 iv7 v7 bVImaj7 bVII7']
};

/** The seven chords of the key's own notes. In minor most songs use V as well as v. */
export function diatonicChords(k: Key, sevenths = false): KeyChord[] {
	return DIATONIC[k.mode][sevenths ? 1 : 0]
		.split(' ')
		.map((roman) => ({ roman, chord: fromRoman(roman, k)! }));
}

/** Whether every tone of a chord is in the key's scale. */
export function isDiatonic(name: string, k: Key): boolean {
	const c = parseChord(name);
	if (!c) return false;
	const scale = scaleClasses(k);
	const own = [...chordClasses(c), ...(c.bass ? [noteClass(c.bass)!] : [])];
	return own.every((pc) => scale.includes(pc));
}

/** "Eb" or "D#", as a melody in this key has it. */
export const spellInKey = (pitchClass: number, k: Key): string =>
	spellClass(pitchClass, k.signature);
