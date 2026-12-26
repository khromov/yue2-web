// The song of the introduction's pictures, as outlines: how loud each of its six stems is over the
// song, a column at a time. Made up, but played like a band: the voice rests in the intro and between its
// lines, the drums strike, the bass holds its notes, and all of them grow in a chorus. The same at every
// visit.

import type { SectionKind, StemKind } from '../../model';

/** The sections of the starter song and their length in columns. */
export const PARTS = [
	{ kind: 'intro', columns: 18 },
	{ kind: 'verse', columns: 35 },
	{ kind: 'chorus', columns: 35 },
	{ kind: 'verse', columns: 35 },
	{ kind: 'chorus', columns: 35 },
	{ kind: 'outro', columns: 18 }
] as const satisfies readonly { kind: SectionKind; columns: number }[];

/** The first column of each, and the end of the last one. */
export const STARTS: readonly number[] = PARTS.reduce(
	(starts, p) => [...starts, starts[starts.length - 1] + p.columns],
	[0]
);
export const COLUMNS = STARTS[PARTS.length];

/** The section a column is in. */
export const partOf = (column: number): number =>
	Math.max(
		0,
		STARTS.findLastIndex((s, i) => i < PARTS.length && s <= column)
	);

/** What a splitter makes of a band, in the order the studio shows it. */
export const STEMS = [
	'vocals',
	'drums',
	'bass',
	'guitar',
	'piano',
	'other'
] as const satisfies readonly StemKind[];
export type Stem = (typeof STEMS)[number];

/** 0..1, scattered, and the same for the same number. */
export function scatter(n: number): number {
	const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
	return x - Math.floor(x);
}

/** A bar of the song, in columns. */
const BAR = 35 / 8;

/** How much each plays in each section. */
const PLAYS: Record<Stem, readonly number[]> = {
	vocals: [0, 0.7, 1, 0.74, 1, 0],
	drums: [0.12, 0.62, 0.95, 0.68, 1, 0.3],
	bass: [0, 0.68, 0.86, 0.7, 0.9, 0.34],
	guitar: [0.5, 0.3, 0.86, 0.36, 0.94, 0.4],
	piano: [0.82, 0.62, 0.66, 0.62, 0.72, 0.8],
	other: [0.3, 0.2, 0.56, 0.3, 0.7, 0.42]
};

/** How each fills its time, 0..1. `variant`: another take of the same. */
const PLAYED: Record<Stem, (column: number, variant: number) => number> = {
	// lines of two bars with a breath after each
	vocals: (c, v) => {
		const line = (c % (2 * BAR)) / (2 * BAR);
		return line > 0.8 ? 0.03 : (0.42 + 0.58 * scatter(c * 1.7 + v)) * Math.sin(0.5 + line * 2.7);
	},
	drums: (c, v) => [1, 0.24, 0.72, 0.36][c % 4] * (0.8 + 0.2 * scatter(c + 40 + v)),
	// a note a bar; another take holds four long ones that swell, a third plays many short ones
	bass: (c, v) => {
		const length = [BAR, 2 * BAR, BAR / 2][v % 3];
		const at = c + 0.5 - STARTS[1];
		const into = at / length - Math.floor(at / length);
		if (v === 1) return 0.1 + 0.9 * Math.sin(Math.PI * into) ** 1.5;
		const struck = 0.78 + 0.22 * scatter(Math.floor(at / length) + v);
		return (1 - (v === 2 ? 0.95 : 0.62) * into) * struck;
	},
	guitar: (c, v) => 0.4 + 0.6 * scatter(c * 2.3 + 90 + v),
	piano: (c, v) => Math.exp((-1.9 * (c % BAR)) / BAR) * (0.75 + 0.25 * scatter(c + 7 + v)) + 0.08,
	other: (c, v) => 0.6 + 0.4 * Math.sin(c / 5.2 + v)
};

/** 0..1: how loud a stem is in a column of the song. */
export const loudness = (stem: Stem, column: number, variant = 0): number =>
	Math.max(0, Math.min(1, PLAYS[stem][partOf(column)] * PLAYED[stem](column, variant)));

/** All six at once. */
export function together(column: number): number {
	const power = STEMS.reduce((sum, stem) => sum + loudness(stem, column) ** 2, 0);
	return Math.min(1, 0.04 + (Math.sqrt(power) / 1.9) ** 1.35);
}
