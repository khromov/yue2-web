// What the stand-in engine plays: a tune of its own, written into the music tokens. A token holds
// its pitch and its place in the note, so the sound can be made of the tokens alone: kept
// tokens, a painted window and a spliced song sound as what they are.

/** MIDI notes, half a beat each. */
const MELODY = [67, 71, 74, 71, 69, 67, 64, 64, 64, 67, 72, 71, 69, 69, 69, 69];
/** Music frames a note lasts. */
export const NOTE = 12;

/** Semitones a stretch written after kept tokens may be above the tune: the seed takes one. */
export const AGAIN = [3, 5, 7, 12];

/** Semitones from the tune of an instrument alone, by the first of these words in its style. */
const SOLO: [RegExp, number][] = [
	[/\b(drums?|percussion|beat)\b/i, -36],
	[/\bbass\b/i, -24],
	[/\bguitar\b/i, -12],
	[/\b(piano|keys|organ|synth)\b/i, 12],
	[/\b(strings|violin|cello)\b/i, 7],
	[/\b(vocals?|voice|cappella|singer)\b/i, 5]
];

/** The style line asks for one instrument or voice alone. */
const ALONE = /\b(solo|cappella|unaccompanied|alone|isolated)\b/i;

/** Semitones from the tune a song with this style is played: 0 unless it is a solo. */
export function soloShift(style: string): number {
	if (!ALONE.test(style)) return 0;
	return SOLO.find(([word]) => word.test(style))?.[1] ?? 2;
}

/** The token (a codec value) of the tune at music frame `k`, `shift` semitones up. */
export function tuneCode(k: number, shift: number): number {
	return (MELODY[Math.floor(k / NOTE) % MELODY.length] + shift) * 100 + (k % NOTE);
}

/** The MIDI note of any token: the tune's own, or one of the middle 7 octaves for others. */
export function pitchOf(code: number): number {
	const p = Math.floor(code / 100);
	return p >= 24 && p < 108 ? p : 24 + (p % 84);
}

/** The frame of its note a token is, 0 to NOTE - 1. */
export function placeOf(code: number): number {
	return (code % 100) % NOTE;
}
