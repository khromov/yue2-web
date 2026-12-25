// How much of the graphics card's memory a model takes, and whether this computer has that much.
// A browser says little of the computer it runs on, so the answer is often that nobody knows.

import type { ModelFamily } from '../../../yue2/backend';
import { FRAME_RATE } from '../../../yue2/constants';

/** Weights of the larger of a model's two halves, which take turns on the card (descriptor.ts). */
const TOWER: Record<ModelFamily, Record<string, number>> = {
	'ftw-4.6b': { Q6_K: 2.2e9, Q8_0: 3e9 },
	'yue2-3b': { Q6_K: 1.8e9, Q8_0: 2.4e9 }
};
/** What it remembers of the song so far: bytes for each step and stream. */
const MEMORY_ROW: Record<ModelFamily, number> = {
	'ftw-4.6b': 152 * 1024,
	'yue2-3b': 112 * 1024
};
/** With the style and the lyrics pulling by a strength of their own. */
const STREAMS = 3;
/** Words, chords and style before the first step, about. */
const PROMPT = 600;

/** Bytes on the graphics card while a song of so many seconds is written; null: not known. */
export function cardMemory(model: ModelFamily, weights: string, seconds: number): number | null {
	const tower = TOWER[model][weights];
	if (tower === undefined) return null;
	return tower + (PROMPT + seconds * FRAME_RATE) * STREAMS * MEMORY_ROW[model];
}

/** What a browser tells: whole GB of memory, rounded down, and never more than `most`. */
export interface Machine {
	gigabytes: number | null;
	/** It may have more: browsers stop counting at 8, newer ones at 32. */
	orMore: boolean;
}

/** navigator.deviceMemory; Safari and Firefox don't have it. */
export function machineOf(deviceMemory: number | undefined): Machine {
	if (!deviceMemory) return { gigabytes: null, orMore: false };
	return { gigabytes: deviceMemory, orMore: deviceMemory === 8 || deviceMemory >= 32 };
}

/** fits: with room to spare; tight: it may not run; unknown: nobody can tell from here. */
export type Suits = 'fits' | 'tight' | 'unknown';

/** Of a computer's memory, the system and the browser want about half. */
const FOR_THE_CARD = 0.5;

export function suits(need: number | null, { gigabytes, orMore }: Machine): Suits {
	if (need === null || gigabytes === null) return 'unknown';
	if (need <= gigabytes * 1e9 * FOR_THE_CARD) return 'fits';
	return orMore ? 'unknown' : 'tight';
}
