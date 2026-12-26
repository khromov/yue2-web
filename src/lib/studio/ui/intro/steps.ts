// The steps of the introduction, and what in them depends on where songs are made. The words are in
// i18n/intro.ts, the pictures in figures.ts.

import type { Setup } from '../../state/setup.svelte';

export const STEPS = ['idea', 'chords', 'band', 'again', 'hum', 'take'] as const;
export type StepId = (typeof STEPS)[number];

/** The step after or before, within the first and the last. */
export const stepBy = (step: number, by: number): number =>
	Math.max(0, Math.min(STEPS.length - 1, step + by));

/**
 * Whether all of it happens on this computer: in the browser, or on a server that says it is this
 * very machine. One that hasn't said so yet is taken for another one: what is told of those is true
 * of any.
 */
export const staysHere = ({ place, server }: Pick<Setup, 'place' | 'server'>): boolean =>
	place === 'browser' || server?.local === true;

/** Of the models that make a song and split it. */
const USUAL_DOWNLOAD = 5e9;

/** Bytes the first song has to fetch, no more exact than "about" is; null: nothing worth a word. */
export function firstDownload({
	place,
	downloads
}: Pick<Setup, 'place'> & { downloads: { total: number } | null }): number | null {
	const bytes = downloads?.total ?? (place === 'browser' ? USUAL_DOWNLOAD : 0);
	if (!bytes) return null;
	const unit = bytes >= 1e9 ? 1e9 : 10 ** (Math.floor(Math.log10(bytes)) - 1);
	return Math.round(bytes / unit) * unit;
}

/** How far a finger goes sideways to turn a step, px, and how much more so than up or down. */
const SWIPE = 48;

/** 1: on, -1: back, 0: that was no swipe. */
export function swiped(dx: number, dy: number): -1 | 0 | 1 {
	if (Math.abs(dx) < SWIPE || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0;
	return dx < 0 ? 1 : -1;
}

/** The first chords of the starter song's verse; its first line is SUNG in figures.ts. */
export const CHORDS = ['Am', 'F', 'C', 'G'] as const;
