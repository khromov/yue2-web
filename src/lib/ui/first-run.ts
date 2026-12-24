// A run downloads the model files it lacks before it makes anything: several GB the first time,
// nothing after (src/lib/yue2/storage.ts caches them). The dock says so while they are missing.

import { ENGINES } from '../engines';
import type { ModelFamily } from '../yue2/backend';
import { TOKENIZER, hfUrl, hubUrl, isOverridden, type HFFile } from '../yue2/models';
import type { Selection } from '../yue2/pipeline';
import { cacheKey, isCached } from '../yue2/storage';

/** The files a run of `selection` downloads: the tokenizer, then the engine's. */
export function runFiles(selection: Selection): HFFile[] {
	const { engine, model, weights, decoder } = selection;
	return [TOKENIZER, ...ENGINES[engine].files(model, weights, decoder)];
}

/**
 * The cache names of every file this version of the app can ask for, in any engine. A cached file
 * by another name was an earlier version's: nothing reads it any more.
 */
export async function currentCacheNames(): Promise<Set<string>> {
	const urls = new Set([hubUrl(TOKENIZER)]);
	for (const d of Object.values(ENGINES))
		for (const model of Object.keys(d.models) as ModelFamily[])
			for (const w of d.models[model] ?? [])
				for (const dec of d.decoders)
					for (const f of d.files(model, w.id, dec.id)) urls.add(hubUrl(f));
	return new Set(await Promise.all([...urls].map(cacheKey)));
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
