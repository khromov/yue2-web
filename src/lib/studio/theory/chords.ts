// Chords by name, as the model reads them in a score: a root (A to G, perhaps with # or b), one of
// fifteen qualities, perhaps another bass after a slash. '' stands for no chord wherever a chord
// name is asked for.

import { fifthsOf, mod, noteClass, plainNoteAt, plainSigns } from './notes';

/** The tones of each quality, as degrees of the major scale on its root. */
const DEGREES = {
	'': '1 3 5',
	m: '1 b3 5',
	dim: '1 b3 b5',
	aug: '1 3 #5',
	'7': '1 3 5 b7',
	maj7: '1 3 5 7',
	m7: '1 b3 5 b7',
	dim7: '1 b3 b5 bb7',
	m7b5: '1 b3 b5 b7',
	sus4: '1 4 5',
	sus2: '1 2 5',
	'6': '1 3 5 6',
	m6: '1 b3 5 6',
	'7sus4': '1 4 5 b7',
	'm(maj7)': '1 b3 5 7'
} as const;

export type Quality = keyof typeof DEGREES;

/** In the order a picker shows them. */
export const QUALITIES: readonly Quality[] = [
	'',
	'm',
	'7',
	'maj7',
	'm7',
	'sus4',
	'sus2',
	'6',
	'm6',
	'7sus4',
	'dim',
	'dim7',
	'm7b5',
	'aug',
	'm(maj7)'
];

export interface Chord {
	/** At most one # or b. */
	root: string;
	quality: Quality;
	/** What the bass plays when that is not the root. */
	bass: string | null;
}

/** Each tone as an interval above the root, in fifths: a note's name plus it is the tone's name. */
const TONES = Object.fromEntries(
	Object.entries(DEGREES).map(([quality, degrees]) => [
		quality,
		degrees.split(' ').map((d) => {
			const [, signs, degree] = /^([b#]*)(\d)$/.exec(d)!;
			const alter = signs.startsWith('b') ? -signs.length : signs.length;
			return fifthsOf('CDEFGAB'[Number(degree) - 1]) + 7 * alter;
		})
	])
) as Record<Quality, number[]>;

/** Other ways people write the fifteen. What is not here nor a quality goes to `nearestChord`. */
const ALIASES: Record<string, Quality> = {
	maj: '',
	major: '',
	M: '',
	min: 'm',
	minor: 'm',
	mi: 'm',
	'-': 'm',
	o: 'dim',
	'°': 'dim',
	'm(b5)': 'dim',
	mb5: 'dim',
	'+': 'aug',
	'(#5)': 'aug',
	dom7: '7',
	M7: 'maj7',
	Maj7: 'maj7',
	ma7: 'maj7',
	major7: 'maj7',
	j7: 'maj7',
	Δ: 'maj7',
	Δ7: 'maj7',
	min7: 'm7',
	minor7: 'm7',
	mi7: 'm7',
	'-7': 'm7',
	o7: 'dim7',
	'°7': 'dim7',
	ø: 'm7b5',
	ø7: 'm7b5',
	'm7(b5)': 'm7b5',
	min7b5: 'm7b5',
	'-7b5': 'm7b5',
	sus: 'sus4',
	'(sus4)': 'sus4',
	'(sus2)': 'sus2',
	maj6: '6',
	M6: '6',
	min6: 'm6',
	'-6': 'm6',
	'7sus': '7sus4',
	'7(sus4)': '7sus4',
	mM7: 'm(maj7)',
	mMaj7: 'm(maj7)',
	mmaj7: 'm(maj7)',
	'm(M7)': 'm(maj7)',
	'min(maj7)': 'm(maj7)',
	minmaj7: 'm(maj7)',
	'-maj7': 'm(maj7)'
};

/** Chords the model has no name for, by the nearest it has. The first that fits counts. */
const NEAREST: readonly (readonly [RegExp, Quality])[] = [
	[/^(m|min|mi|-)\(?(maj|Maj|M|Δ)/, 'm(maj7)'],
	[/^(m|min|mi|-)(7|9|11|13).*(b5|-5)/, 'm7b5'],
	[/^(m|min|mi|-)(6|\(?add6)/, 'm6'],
	[/^(m|min|mi|-)(7|9|11|13)/, 'm7'],
	[/^(maj|Maj|ma|M|Δ|j)\(?(7|9|11|13)/, 'maj7'],
	[/^(dim|o|°)(7|9|11)/, 'dim7'],
	[/^(dim|o|°)/, 'dim'],
	[/^ø/, 'm7b5'],
	[/^(aug|\+)(7|9)/, '7'],
	[/^(aug|\+)/, 'aug'],
	[/(7|9|11|13).*sus|sus.*(7|9|11|13)|^11/, '7sus4'],
	[/sus2/, 'sus2'],
	[/sus/, 'sus4'],
	[/^(maj|M)?6/, '6'],
	[/^(7|9|13|alt)/, '7'],
	[/^(m(?!aj)|min|mi|-)/, 'm'],
	// Fifths, added seconds and fourths, and what nobody has heard of: the plain triad
	[/^(5|2|4|\(?add|\(|$|maj|Maj|M|ma)/, '']
];

function split(text: string): { root: string; suffix: string; bass: string | null } | null {
	const t = plainSigns(text).replace(/\s+/g, '');
	// H is B in the German and Nordic naming. B stays B: the scores mean the English one.
	const m = /^([A-Ha-h](?:##|bb|#|b)?)(.*?)(?:\/([A-Ha-h](?:##|bb|#|b)?))?$/.exec(t);
	if (!m) return null;
	const note = (n: string) => {
		const name = n[0].toUpperCase().replace('H', 'B') + n.slice(1);
		return noteClass(name) === null ? null : plainNoteAt(fifthsOf(name));
	};
	const root = note(m[1]);
	return root === null ? null : { root, suffix: m[2], bass: m[3] ? note(m[3]) : null };
}

function build(root: string, quality: Quality, bass: string | null): Chord {
	return { root, quality, bass: bass && noteClass(bass) === noteClass(root) ? null : bass };
}

const isQuality = (s: string): s is Quality => Object.hasOwn(DEGREES, s);

/** A chord name in any common spelling ("Amin7", "B♭Δ", "am") of a chord the model can read. */
export function parseChord(text: string): Chord | null {
	const p = split(text);
	if (!p) return null;
	if (isQuality(p.suffix)) return build(p.root, p.suffix, p.bass);
	return Object.hasOwn(ALIASES, p.suffix) ? build(p.root, ALIASES[p.suffix], p.bass) : null;
}

/** Like parseChord, but "C9" is taken for C7 and "Dadd9" for D; `exact` says whether it had to. */
export function nearestChord(text: string): { chord: Chord; exact: boolean } | null {
	const exact = parseChord(text);
	if (exact) return { chord: exact, exact: true };
	const p = split(text);
	const near = p && NEAREST.find(([pattern]) => pattern.test(p.suffix));
	return p && near ? { chord: build(p.root, near[1], p.bass), exact: false } : null;
}

/** The name as the model reads it. */
export function chordName(c: Chord): string {
	return c.root + c.quality + (c.bass ? `/${c.bass}` : '');
}

/** Whether a name is written exactly as the model reads it. */
export function isChordName(name: string): boolean {
	const c = parseChord(name);
	return c !== null && chordName(c) === name;
}

/** The names of its tones from the root up, without the bass: Am7 is A C E G. */
export function chordTones(c: Chord): string[] {
	const root = fifthsOf(c.root);
	return TONES[c.quality].map((t) => plainNoteAt(root + t));
}

/** Pitch classes (0 is C) of its tones from the root up, without the bass. */
export function chordClasses(c: Chord): number[] {
	return chordTones(c).map((t) => noteClass(t)!);
}

/** The pitch class of its lowest note. */
export function bassClass(c: Chord): number {
	return noteClass(c.bass ?? c.root)!;
}

/** MIDI notes in root position, the root the first one at or above `low`. */
export function chordPitches(c: Chord, low = 60): number[] {
	const classes = chordClasses(c);
	const root = low + mod(classes[0] - low, 12);
	return classes.map((pc) => root + mod(pc - classes[0], 12));
}

/**
 * The bass of a slash chord by its best name: a chord tone as the chord spells it (D/F#, not
 * D/Gb), anything else as given.
 */
export function spellBass(root: string, quality: Quality, bass: string): string {
	const tones = chordTones({ root, quality, bass: null });
	return tones.find((t) => noteClass(t) === noteClass(bass)) ?? bass;
}

/** For people: "B♭m7♭5" for "Bbm7b5". */
export function prettyChord(name: string): string {
	const sign = (s: string) => (s === 'b' ? '♭' : '♯');
	return name
		.replace(/([A-G])([b#])/g, (_, n: string, s: string) => n + sign(s))
		.replace(/b5/, '♭5');
}
