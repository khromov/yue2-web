// The metronome: where its clicks fall, and what they sound like.

import type { Meter } from '../model';
import { frameOfBeat, RATE } from './sound';

export interface Click {
	/** Frame from the song's start; below 0 in a count-in at the start. */
	at: number;
	/** The first of a bar. */
	accent: boolean;
}

/** Quarter notes from click to click: one a beat of the meter. */
export function clickBeats(m: Meter): number {
	return 4 / m.unit;
}

/** The clicks in frames [from, to) of the song. Bars are counted from its start. */
export function clicksBetween(m: Meter, tempo: number, from: number, to: number): Click[] {
	const beat = clickBeats(m);
	const frames = ((beat * 60) / tempo) * RATE;
	const out: Click[] = [];
	for (let i = Math.floor(from / frames) - 1; ; i++) {
		const at = frameOfBeat(i * beat, tempo);
		if (at >= to) return out;
		if (at >= from) out.push({ at, accent: ((i % m.beats) + m.beats) % m.beats === 0 });
	}
}

/**
 * Frames from the first click of a count-in to the beat it leads to. Counted between the two places,
 * as each is rounded to a frame by itself: a frame too few and the first click is left out.
 */
export function countInFrames(tempo: number, beat: number, quarters: number): number {
	return frameOfBeat(beat, tempo) - frameOfBeat(beat - quarters, tempo);
}

export const CLICK_FRAMES = 2400;

/** One click: a short high knock, higher on the bar's first beat. */
export function clickSound(accent: boolean): Float32Array<ArrayBuffer> {
	const out = new Float32Array(CLICK_FRAMES);
	const hz = accent ? 1760 : 1175;
	for (let i = 0; i < out.length; i++) {
		const t = i / RATE;
		const x = Math.sin(2 * Math.PI * hz * t) + 0.35 * Math.sin(2 * Math.PI * hz * 2.76 * t);
		const edge = Math.min(1, i / 24, (out.length - 1 - i) / 480);
		out[i] = (accent ? 0.42 : 0.3) * x * Math.exp(-t / 0.009) * edge;
	}
	return out;
}
