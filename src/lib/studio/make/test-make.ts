// For the specs: several takes from beginning to end, as state/recipes.ts makes them for the studio.

import type { Made, SongJob } from './jobs';
import { make, splitStems, type MakeHandlers, type MakeTools } from './run';
import { checkSolo, listenTo } from './solo';

type Handlers = MakeHandlers & { onMade?(made: Made, job: number): void };

/** Songs of the band: `onMade` gets each once it is made and again once it is split. */
export async function makeAll(
	tools: MakeTools,
	jobs: readonly SongJob[],
	h: Handlers = {},
	signal?: AbortSignal
): Promise<Made[]> {
	const songs: Made[] = [];
	for (const [i, job] of jobs.entries()) {
		songs.push(await make(tools, job, h, signal));
		h.onMade?.(songs[i], i);
	}
	for (const [i, made] of songs.entries()) {
		if (made.stems.length) continue;
		songs[i] = await splitStems(tools, made, h, signal);
		h.onMade?.(songs[i], i);
	}
	return songs;
}

/** Instruments alone: `onMade` gets each once it was listened to, and again after the splitter. */
export async function makeSolos(
	tools: MakeTools,
	jobs: readonly SongJob[],
	{ check = true, clean = false }: { check?: boolean; clean?: boolean } = {},
	h: Handlers = {}
): Promise<Made[]> {
	const solos: Made[] = [];
	for (const [i, job] of jobs.entries()) {
		solos.push(await listenTo(tools, await make(tools, job, h), h));
		h.onMade?.(solos[i], i);
	}
	if (check)
		for (const [i, made] of solos.entries()) {
			solos[i] = await checkSolo(tools, made, { clean }, h);
			h.onMade?.(solos[i], i);
		}
	return solos;
}
