// The files of a finished job, in a folder of its own under RESULTS_DIR (named by the job's id),
// and the finishing touches of a whole song.

import { chmod, lstat, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { JobKind } from '../../src/lib/remote/protocol';
import type { StemKind } from '../../src/lib/studio/model';
import { NATIVE_STEMS } from '../../src/lib/studio/separation/native';
import { SAMPLE_RATE } from '../../src/lib/yue2/constants';
import { encodeWav, normalizeAudio, softStart } from '../../src/lib/yue2/wav';

/** A song's WAV; a render's raw sound and latents (float32, no header). */
export const SONG_WAV = 'song.wav';
export const AUDIO_F32 = 'audio.f32';
export const LATENTS_F32 = 'latents.f32';
/** The sound a split is of. The stems lie beside it, by their names. */
export const MIX_F32 = 'mix.f32';

export interface ResultFile {
	path: string;
	type: string;
}

export type ResultPart = 'audio' | 'latents' | StemKind;

/** What a job of this kind leaves to download, once it is done. */
export function resultFile(kind: JobKind, what: ResultPart, folder: string): ResultFile | null {
	if (kind === 'split')
		return NATIVE_STEMS.some((s) => s === what)
			? { path: join(folder, `${what}.f32`), type: 'application/octet-stream' }
			: null;
	if (kind === 'generate' && what === 'audio')
		return { path: join(folder, SONG_WAV), type: 'audio/wav' };
	if (kind === 'render' && (what === 'audio' || what === 'latents'))
		return {
			path: join(folder, what === 'audio' ? AUDIO_F32 : LATENTS_F32),
			type: 'application/octet-stream'
		};
	return null;
}

/**
 * A `generate` job's sound as the page finishes a take (app.svelte.ts makeTake): yue2.cpp's
 * normalisation, then the 10 ms fade-in, as a 24-bit WAV. Never for the studio, whose splices need
 * the old and the new at the level they were made.
 */
export function finishSong(audio: Float32Array): Blob {
	normalizeAudio(audio);
	softStart(audio, 2, SAMPLE_RATE);
	return encodeWav(audio, 2, SAMPLE_RATE, 'wav24');
}

/** Lyrics and songs are for no other user of this machine. */
const PRIVATE = 0o700;

/** Make the folder of a job's files. */
export async function makeFolder(folder: string) {
	await mkdir(folder, { recursive: true, mode: PRIVATE });
}

/**
 * Make RESULTS_DIR. One that a person named is theirs to open to others. The server's `own` is in a
 * place that all users of a machine may share (/tmp on Linux), where another can have made it
 * first, to look into.
 */
export async function openResults(dir: string, own: boolean) {
	await makeFolder(dir);
	if (!own) return;
	if (process.getuid && (await lstat(dir)).uid !== process.getuid())
		throw new Error(`${dir} belongs to another user: set RESULTS_DIR to a folder of your own.`);
	await chmod(dir, PRIVATE);
}

const JOB_FILES = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.wav)?$/;

/** Remove what an earlier run left: only what is named as this server names it. */
export function isJobFile(name: string): boolean {
	return JOB_FILES.test(name);
}

export async function removeFolder(folder: string) {
	await rm(folder, { recursive: true, force: true }).catch(() => {});
}
