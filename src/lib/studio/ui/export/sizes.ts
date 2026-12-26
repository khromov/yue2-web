// How big a file will be, before it is made.

import type { AudioFormat } from '../../audio/export';
import { RATE } from '../../audio/sound';
import { LATENT_DIM } from '../../../yue2/constants';
import type { Project } from '../../model';
import { usedSounds } from '../../store/uses';

/** LAME's V0 gives 220 to 260 kbit/s on music (mp3/encode.ts). */
const MP3_BYTES = 240_000 / 8;
const DEPTH = { wav16: 2, wav24: 3 } as const;

/** Bytes of a stereo sound; exact for a WAV, a guess for an MP3. */
export function soundBytes(seconds: number, format: AudioFormat): number {
	if (format === 'mp3') return Math.round(seconds * MP3_BYTES);
	return 44 + Math.round(seconds * RATE) * 2 * DEPTH[format];
}

/** Of a project's file: its sounds, and what the model needs to go on from each song. */
export function projectBytes(p: Project): number {
	const used = usedSounds(p);
	const sounds = p.assets.filter((a) => used.has(a.id)).reduce((sum, a) => sum + a.bytes, 0);
	const songs = p.songs.filter((s) => s.latents);
	// a frame of latents for every music token, 32-bit numbers
	return sounds + songs.reduce((sum, s) => sum + s.tokens.length * LATENT_DIM * 4, 0);
}
