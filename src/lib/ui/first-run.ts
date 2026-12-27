// A run downloads the model files it lacks before it makes anything: several GB the first time,
// nothing after (src/lib/yue2/storage.ts caches them). The dock says so while they are missing.

import { ENGINES } from '../engines';
import { SPLITTERS } from '../studio/separation/catalog';
import { VOICE_IDS, voiceFiles } from '../studio/voice/catalog';
import type { ModelFamily } from '../yue2/backend';
import { TOKENIZER, hfUrl, hubUrl, isOverridden, type HFFile } from '../yue2/models';
import type { Selection } from '../yue2/pipeline';
import { cacheKey, isCached } from '../yue2/storage';

/** The files a run of `selection` downloads: the tokenizer, then the engine's. */
export function runFiles(selection: Selection): HFFile[] {
	const { engine, model, weights, decoder } = selection;
	return [TOKENIZER, ...ENGINES[engine].files(model, weights, decoder)];
}

/** Every file this version of the app can ask for, in any engine and in the studio, once each. */
export function knownFiles(): HFFile[] {
	const files = [TOKENIZER];
	for (const engine of Object.values(ENGINES))
		for (const model of Object.keys(engine.models) as ModelFamily[])
			for (const w of engine.models[model] ?? [])
				for (const d of engine.decoders) files.push(...engine.files(model, w.id, d.id));
	for (const { file, fileF32 } of Object.values(SPLITTERS))
		files.push(file, ...(fileF32 ? [fileF32] : []));
	files.push(...VOICE_IDS.flatMap(voiceFiles));
	return [...new Map(files.map((f) => [hubUrl(f), f])).values()];
}

/** Their cache names. A cached file by another name was an earlier version's: nothing reads it. */
export async function currentCacheNames(): Promise<Set<string>> {
	return new Set(await Promise.all(knownFiles().map((f) => cacheKey(hubUrl(f)))));
}

/**
 * Whether a run of `selection` downloads files first: one isn't cached yet, or only in part. A
 * model mirror's files never count: they are read from the mirror on every run, never cached.
 * Null when the browser can't tell (no private file storage).
 */
export async function needsDownload(
	selection: Selection,
	cached: (url: string, size: number) => Promise<boolean> = isCached
): Promise<boolean | null> {
	try {
		for (const f of runFiles(selection)) {
			const url = hfUrl(f);
			if (!isOverridden(url) && !(await cached(url, f.size))) return true;
		}
		return false;
	} catch {
		return null;
	}
}
