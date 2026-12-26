// Note names. Everything is counted on the line of fifths (… Bb -2, F -1, C 0, G 1, D 2 …): there a
// name is one number, a key signature is a stretch of the line, and transposing is an addition.

const FIFTHS = 'FCGDAEB';
const NATURAL: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const mod = (a: number, n: number) => ((a % n) + n) % n;

/** "Bb", "F##", "c♯" as [letter, sharps minus flats]; null: not a note name. */
export function readNote(text: string): { letter: string; alter: number } | null {
	const m = /^([A-Ga-g])(#{0,2}|b{0,2})$/.exec(plainSigns(text));
	if (!m) return null;
	return { letter: m[1].toUpperCase(), alter: m[2].startsWith('b') ? -m[2].length : m[2].length };
}

/** ♭ and ♯ as the b and # that scores and chord names are written with. */
export function plainSigns(text: string): string {
	return text.replace(/♭/g, 'b').replace(/♯/g, '#').replace(/𝄫/gu, 'bb').replace(/𝄪/gu, '##');
}

/** 0 (C) to 11 (B); null: not a note name. */
export function noteClass(name: string): number | null {
	const n = readNote(name);
	return n && mod(NATURAL[n.letter] + n.alter, 12);
}

/** Where a name lies on the line of fifths; the name must be one. */
export function fifthsOf(name: string): number {
	const n = readNote(name);
	if (!n) throw new Error(`Not a note name: ${name}`);
	return FIFTHS.indexOf(n.letter) - 1 + 7 * n.alter;
}

/** The name at a place on the line of fifths: 0 C, 1 G, 7 C#, -2 Bb, 13 F##. */
export function noteAt(fifths: number): string {
	const alter = Math.floor((fifths + 1) / 7);
	return FIFTHS[mod(fifths + 1, 7)] + (alter < 0 ? 'b' : '#').repeat(Math.abs(alter));
}

/** The same sound by a name with at most one sign: F## (13) is G, Bbb (-9) is A. */
export function plainNoteAt(fifths: number): string {
	// From Fb, -8, to B#, 12
	const over = fifths > 12 ? Math.ceil((fifths - 12) / 12) : 0;
	const under = fifths < -8 ? Math.ceil((-8 - fifths) / 12) : 0;
	return noteAt(fifths + 12 * (under - over));
}

/**
 * A pitch class as the scores of the model spell it under a key signature (sharps, or minus the
 * flats): the twelve names from two fifths below the signature's own place up. In C that is Bb F C
 * … G# D#, in Bb it is Ab … C#.
 */
export function spellClass(pitchClass: number, signature: number): string {
	const low = signature - 2;
	return noteAt(low + mod(pitchClass * 7 - low, 12));
}

/** "C#4" for 61: the note's name in the key with its octave (60 is C4). */
export function pitchName(pitch: number, signature = 0): string {
	const name = spellClass(mod(pitch, 12), signature);
	const { letter, alter } = readNote(name)!;
	// B# belongs to the octave below the C it sounds like, Cb to the one above
	return `${name}${(pitch - alter - NATURAL[letter]) / 12 - 1}`;
}
