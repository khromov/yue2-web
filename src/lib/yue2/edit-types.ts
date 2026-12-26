// The studio's engine operations (docs/STUDIO.md): what the pipeline does for the editor besides
// the old page's whole songs. One definition for every place they run: the page's worker, the
// remote server's WebGPU process and the Blood engine behind that server.
//
// Everything the editor makes comes from two operations:
//   music   write music tokens, optionally going on from tokens that are kept
//   render  paint the sound of music tokens, a whole song or a window of one
// Redoing a section is a `music` that keeps what is before it, a splice of token lists (the
// editor's own), and a `render` of the window.

import type { Selection, StageTiming, Stage } from './pipeline';
import type { GenerateRequest } from './request';

/** How hard the style and the lyrics pull from a frame on (until the next span's). */
export interface GuidanceSpan {
	/** First music frame it holds for, counted from the song's start, kept tokens included. */
	from: number;
	/** As GenerateRequest.cfgScale and cfgLyrics. */
	cfgScale: number;
	cfgLyrics: number | null;
}

/**
 * One style tag or lyric line made stronger or weaker, by a guidance stream whose prompt lacks it:
 * logits += weight * (conditional - without). The editor has it for tags, upwards only: what was
 * heard of both is in docs/STUDIO.md.
 */
export interface Emphasis {
	kind: 'tag' | 'line';
	/** The tag or the line as the request has it. The capitals of a tag don't matter. */
	text: string;
	/** 0: as it is; above 0 stronger, below 0 weaker. */
	weight: number;
}

/** Write music tokens. The request needs its score (`abc`) unless its `cot` is 'off'. */
export interface MusicJob {
	selection: Selection;
	/** `duration` caps the whole song, kept tokens included; `lmSeed` draws the new ones. */
	request: GenerateRequest;
	/** Exact ids of request.abc, when the model wrote it (else the text is encoded). */
	abcIds?: number[];
	/** Codec values (0..32767) the song begins with: they come back unchanged, then new ones. */
	keep?: number[];
	/** Sorted by `from`, the first at 0. Absent: the request's own guidance throughout. */
	guidance?: GuidanceSpan[];
	emphasis?: Emphasis[];
}

export interface MusicResult {
	/** The kept tokens, then the new ones: codec values. */
	tokens: number[];
	/** How many of them were kept. */
	kept: number;
	/** The seed that was used. */
	lmSeed: number;
	/** The budget ended the music before the model did. */
	truncated: boolean;
	timings: Partial<Record<Stage, StageTiming>>;
}

/** A stretch of a song to paint, in music frames (25 a second). */
export interface RenderWindow {
	/** First frame wanted and one past the last. */
	from: number;
	to: number;
	/**
	 * Frames read and painted on each side for the sound to join on, cut at the song's ends
	 * (WINDOW_MARGIN when absent).
	 */
	margin?: number;
	/**
	 * The song's present latents, [frames, 64], for frames [from - margin, to + margin) after that
	 * cut. The margins are held to them all through the solve, so the new sound grows out of the
	 * old. Those inside the window are ignored. Absent: the margins are painted freely.
	 */
	known?: Float32Array;
}

/**
 * 12 s a side. Measured on six redone choruses against the whole song painted again (log-mel
 * distance): 4.7 dB with 3 s, 2.8 with 6 s, 2.05 with 12 s, where the level and the bass agree
 * too; 18 s added nothing clear.
 */
export const WINDOW_MARGIN = 300;

export interface RenderJob {
	selection: Selection;
	/** The song's request; `seed` draws the sound's noise. `semanticTokens` is ignored. */
	request: GenerateRequest;
	abcIds?: number[];
	/** The whole song's tokens, also when only a window of it is painted. */
	tokens: number[];
	/** Absent: the whole song. */
	window?: RenderWindow;
}

export interface RenderResult {
	/**
	 * Planar stereo at 48 kHz, exactly as decoded: not normalised, no fade, and it may pass 1.
	 * The editor's mixer owns the level, and a splice needs the old and the new at the same one.
	 */
	audio: Float32Array;
	/**
	 * Music frame the audio begins at, and how many it holds. For a window it is a little more
	 * than what was asked (up to 1 s a side, less at the song's ends), for the crossfades.
	 */
	audioFrom: number;
	audioFrames: number;
	/** Latents of the frames asked for: [to - from, 64], or the whole song's. */
	latents: Float32Array;
	seed: number;
	timings: Partial<Record<Stage, StageTiming>>;
}
