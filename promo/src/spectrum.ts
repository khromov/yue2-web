import data from '../data/spectrum.json';
import { clamp, mix } from './maths.ts';

const unpack = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const spectrum = unpack(data.spectrum);
const low = unpack(data.low);
const level = unpack(data.level);

export const BANDS = data.bands;

const read = (v: Uint8Array, t: number, wide: number, i: number) => {
	const f = clamp(t * data.rate, 0, data.frames - 1.001);
	const a = Math.floor(f);
	return mix(v[a * wide + i], v[(a + 1) * wide + i], f - a) / 255;
};
/** How loud band `i` of the song is at trailer time `t`, 0..1. */
export const band = (t: number, i: number) => read(spectrum, t, BANDS, i);
/** The kick drum and bass. */
export const bass = (t: number) => read(low, t, 1, 0);
export const loudness = (t: number) => read(level, t, 1, 0);
