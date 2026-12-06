// Prompt assembly: port of yue2.cpp src/prompt.h, plus Ruach Studio's dual guidance stream.
//
//   [EOD] instruction\n[Tags]\nstyle\n[Lyrics]\nlyrics\n [ABC_START] score [ABC_END] [MUSIC_START]
//
// The style and lyrics reach the model verbatim. The unconditional stream keeps the instruction
// alone (and the same score); the dual-guidance "styled" stream is the full prompt with an empty
// lyrics section.

import { ABC_END, ABC_START, EOD, MUSIC_START } from './constants';

export type Cot = 'full' | 'melody' | 'off';
type Encode = (text: string) => number[];

export function instruction(cot: Cot): string {
	if (cot === 'off') return 'Generate music with codec tokens from the given conditions.';
	if (cot === 'melody') {
		return 'Generate a melody-only ABC transcription without chord symbols, then generate music with codec tokens from the given conditions.';
	}
	return 'Generate a chord-annotated ABC transcription, then generate music with codec tokens from the given conditions.';
}

export function requestText(cot: Cot, style: string, lyrics: string): string {
	return `${instruction(cot)}\n[Tags]\n${style}\n[Lyrics]\n${lyrics}\n`;
}

/**
 * The conditional stream. With abcIds = null in melody/full mode it stops after ABC_START: the
 * prefix the score stage starts from.
 */
export function buildPromptIds(
	encode: Encode,
	cot: Cot,
	style: string,
	lyrics: string,
	abcIds: number[] | null
): number[] {
	const ids = [EOD, ...encode(requestText(cot, style, lyrics)), ABC_START];
	if (cot === 'off') return [...ids, ABC_END, MUSIC_START];
	if (!abcIds) return ids;
	return [...ids, ...abcIds, ABC_END, MUSIC_START];
}

/** The unconditional stream: the instruction alone, then the same score. */
export function buildNegativeIds(encode: Encode, cot: Cot, abcIds: number[] | null): number[] {
	const ids = [EOD, ...encode(instruction(cot))];
	if (cot === 'off') return [...ids, MUSIC_START];
	return [...ids, ABC_START, ...(abcIds ?? []), ABC_END, MUSIC_START];
}

/** Dual guidance: the full prompt with an empty lyrics section (style and score kept). */
export function buildLyriclessIds(
	encode: Encode,
	cot: Cot,
	style: string,
	abcIds: number[] | null
): number[] {
	return buildPromptIds(encode, cot, style, '', abcIds);
}

/** Guidance the protocol applies when the request leaves cfg_scale unset. */
export function defaultGuidance(cot: Cot): number {
	return cot === 'off' ? 1.01 : 1.0;
}
