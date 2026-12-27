// From sections to what the model is asked (yue2/request.ts): the words with the tags it knows, the
// style line, how long, how strong. The score comes from theory/score.ts. Which sections, and what
// for, is band.ts, redo.ts and solo.ts.

import { FRAME_RATE } from '../../yue2/constants';
import type { GuidanceSpan } from '../../yue2/edit-types';
import type { Cot } from '../../yue2/prompt';
import { defaultRequest, type GenerateRequest } from '../../yue2/request';
import {
	secondsPerBeat,
	sectionBeats,
	styleTags,
	type ChordSpan,
	type Meter,
	type Project,
	type Section,
	type SectionKind,
	type Strength
} from '../model';
import { isSung } from '../theory/score';
import { cutChords, SAME, totalBeats } from '../theory/spans';

/** What of a project every song made for it shares. */
export type Form = Pick<Project, 'tempo' | 'meter' | 'key' | 'style' | 'strength'>;

/** Settings of the person that hold for every job: steps, solver, sampling, fast mode. */
export type BaseRequest = Partial<
	Pick<
		GenerateRequest,
		'steps' | 'solver' | 'fast' | 'semanticSampling' | 'abcSampling' | 'scoreGuard' | 'planRetries'
	>
>;

/**
 * The tags of the words, as the songs the model is known by have them. An instrument's solo is
 * "Instrumental Break" there twelve times, "Solo" once.
 */
export const LYRIC_TAGS: Record<SectionKind, string> = {
	intro: 'Intro',
	verse: 'Verse',
	'pre-chorus': 'Pre-Chorus',
	chorus: 'Chorus',
	'post-chorus': 'Post-Chorus',
	bridge: 'Bridge',
	lead: 'Instrumental Break',
	interlude: 'Interlude',
	outro: 'Outro'
};

/** The lines to sing: no blank ones, and no [tag] of the person's own on a line by itself. */
export function sungLines(lyrics: string): string[] {
	return lyrics
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line && !/^(\[[^\]]*\]\s*)+$/.test(line));
}

/** Whether words are sung in a section. A [tag] by itself is none. */
export const hasWords = (s: Pick<Section, 'kind' | 'lyrics'>): boolean =>
	isSung(s) && sungLines(s.lyrics).length > 0;

/** A section for theory/score.ts, which gives the tune to a singer wherever `lyrics` has any text. */
export const forScore = (s: Section): Section => (hasWords(s) ? s : { ...s, lyrics: '' });

/** Every section's tag with its words; one that isn't sung has the tag alone. */
export function lyricsText(sections: readonly Pick<Section, 'kind' | 'lyrics'>[]): string {
	return sections
		.map((s) => {
			const lines = hasWords(s) ? sungLines(s.lyrics) : [];
			return [`[${LYRIC_TAGS[s.kind]}]`, ...lines].join('\n') + '\n';
		})
		.join('\n');
}

/**
 * The style as the model reads it best: "Instrumental" before all else where nothing is sung, and
 * the project's tempo at the end, whatever tempo the person's line names.
 */
export function styleLine(style: string, tempo: number, instrumental: boolean): string {
	return [
		...(instrumental ? ['Instrumental'] : []),
		...styleTags(style),
		`${Math.round(tempo)} BPM`
	].join(', ');
}

// ------------------------------------------------------------------------------------ length

/** What takes usually do: they set off 57 ms late (113 of them, docs/STUDIO.md). */
export const USUAL_LATE = 0.06;

/** Music frames a job must write at least, and may write at most. */
export interface Length {
	floor: number;
	budget: number;
}

export const beatsOf = (sections: readonly Section[], meter: Meter): number =>
	sections.reduce((sum, s) => sum + sectionBeats(s, meter), 0);

/**
 * Room for so many beats. The model may not end before they are over: what it leaves out would be
 * silence in the last section. What it may add is for the last chord to ring, and for a take that
 * plays a little slow.
 */
export function lengthFor(beats: number, tempo: number): Length {
	const seconds = beats * secondsPerBeat(tempo);
	const floor = Math.ceil((USUAL_LATE + seconds) * FRAME_RATE);
	return { floor, budget: floor + Math.ceil((1.5 + 0.015 * seconds) * FRAME_RATE) };
}

/** `duration` for so many frames. Half a frame more: the engine rounds down. */
export const durationOf = (frames: number): number => (frames + 0.5) / FRAME_RATE;

/**
 * Seconds a song can be and still be painted at once: the sound stage has room for 7 to 8 minutes
 * beside the words and the score.
 */
export const LONGEST_SONG = 7 * 60;

// ------------------------------------------------------------------------------------ guidance

/**
 * The strength from each section on, `frames[i]` being where section i begins: one entry for each
 * change. A single one: it holds throughout.
 */
export function strengthSpans(
	strengths: readonly Strength[],
	frames: readonly number[]
): GuidanceSpan[] {
	const out: GuidanceSpan[] = [];
	for (const [i, { style: cfgScale, lyrics: cfgLyrics }] of strengths.entries()) {
		const from = i === 0 ? 0 : frames[i];
		const last = out.at(-1);
		if (last?.cfgScale === cfgScale && last.cfgLyrics === cfgLyrics) continue;
		// two that begin on one frame: the later one holds
		if (last?.from === from) out.pop();
		out.push({ from, cfgScale, cfgLyrics });
	}
	return out;
}

// ------------------------------------------------------------------------------------ request

export interface RequestParts {
	/** As the model shall read it: styleLine(). */
	style: string;
	lyrics: string;
	abc: string;
	cot: Cot;
	length: Length;
	lmSeed: number;
	seed: number;
	spans: readonly GuidanceSpan[];
	base?: BaseRequest;
}

/** The request, and the guidance over time where it changes. */
export function buildRequest(parts: RequestParts): {
	request: GenerateRequest;
	guidance?: GuidanceSpan[];
} {
	const { style, lyrics, abc, cot, length, lmSeed, seed, spans, base } = parts;
	const defaults = defaultRequest();
	const { semanticSampling = defaults.semanticSampling } = base ?? {};
	const request: GenerateRequest = {
		...defaults,
		...base,
		style,
		lyrics,
		abc,
		cot,
		duration: durationOf(length.budget),
		semanticSampling: {
			...semanticSampling,
			minTokens: Math.min(length.floor, semanticSampling.maxTokens)
		},
		lmSeed,
		seed
	};
	if (spans.length) {
		request.cfgScale = spans[0].cfgScale;
		request.cfgLyrics = spans[0].cfgLyrics;
	}
	return spans.length > 1 ? { request, guidance: [...spans] } : { request };
}

// ------------------------------------------------------------------------------------ chords

/** The chords of the sections in one row, each section's cut or filled to its bars. */
export function chordRow(sections: readonly Section[], meter: Meter): ChordSpan[] {
	return sections.flatMap((s) => {
		const beats = sectionBeats(s, meter);
		const row = cutChords(s.chords, 0, beats);
		const left = beats - totalBeats(row);
		return left > SAME ? [...row, { chord: '', beats: left }] : row;
	});
}
