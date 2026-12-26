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

/** A request's guidance with nothing left open, and the streams it needs beside the conditional. */
export interface Guidance {
	/** Of the style (and of everything, when the lyrics have none of their own). */
	scale: number;
	lyrics: number;
	/** The unconditional stream is needed. */
	guided: boolean;
	/** So is the one without the lyrics: they have a scale of their own. */
	split: boolean;
}

export function resolveGuidance(cot: Cot, cfgScale: number, cfgLyrics: number | null): Guidance {
	// A negative guidance means the protocol default (yue2_default_guidance: 1.01 in off mode)
	const scale = cfgScale < 0 ? defaultGuidance(cot) : cfgScale;
	const lyrics = cfgLyrics ?? scale;
	const split = lyrics >= 0 && lyrics !== scale;
	return { scale, lyrics, guided: scale !== 1 || split, split };
}

/** The prompts of a music stage's guidance streams: [conditional, unconditional?, lyricless?]. */
export function buildStreams(
	encode: Encode,
	cot: Cot,
	style: string,
	lyrics: string,
	abcIds: number[] | null,
	needs: Pick<Guidance, 'guided' | 'split'>
): number[][] {
	const streams = [buildPromptIds(encode, cot, style, lyrics, abcIds)];
	if (needs.guided) streams.push(buildNegativeIds(encode, cot, abcIds));
	if (needs.split) streams.push(buildLyriclessIds(encode, cot, style, abcIds));
	return streams;
}
