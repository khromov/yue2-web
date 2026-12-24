// The model files this server runs, and fetching them into MODELS_DIR: by the GPU process when it
// starts (PREFETCH), or ahead of time by `bun run fetch-models` (fetch-models.ts).

import {
	DECODER_FILES,
	GGUF,
	TOKENIZER,
	hfUrl,
	setModelBaseOverride,
	type HFFile
} from '../../src/lib/yue2/models';
import { openSource, setSourceOpener } from '../../src/lib/yue2/storage';
import type { Config } from './config';
import { diskOpener } from './storage';

/** Model files come from MODELS_DIR, downloaded there from Hugging Face (or MODELS_BASE). */
export function useModelsDir(cfg: Config) {
	if (cfg.modelsBase) setModelBaseOverride(cfg.modelsBase);
	setSourceOpener(diskOpener(cfg.modelsDir, cfg.modelsBase));
}

/** Every file the allowed models and decoders need, the tokenizer first, each once. */
export function modelFiles(cfg: Pick<Config, 'models' | 'decoders'>): HFFile[] {
	const files: HFFile[] = [TOKENIZER];
	for (const [model, weights] of Object.entries(cfg.models))
		for (const w of weights ?? [])
			files.push((GGUF as Record<string, Record<string, HFFile>>)[model]![w]!);
	for (const d of cfg.decoders) files.push(...DECODER_FILES[d]);
	const seen = new Set<string>();
	return files.filter((f) => {
		const key = `${f.repo}/${f.path}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

export const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(2)} GB`;

/** A progress line at least this often, and at every 10 %. */
const LOG_EVERY_MS = 15_000;

/**
 * Download what is missing of `files` (resuming partial downloads) and check the sizes of what
 * is there. Logs each file's progress. Resolves with the files that failed.
 */
export async function fetchModels(files: HFFile[], log: (m: string) => void): Promise<HFFile[]> {
	const failed: HFFile[] = [];
	for (const f of files) {
		const t0 = performance.now();
		let first = -1;
		let next = 0.1;
		let logged = t0;
		try {
			await openSource(hfUrl(f), {
				size: f.size,
				onProgress: (loaded, total) => {
					if (first < 0) first = loaded;
					const now = performance.now();
					if (loaded / total < next && loaded < total && now - logged < LOG_EVERY_MS) return;
					logged = now;
					next = Math.floor((loaded / total) * 10) / 10 + 0.1;
					const secs = (performance.now() - t0) / 1000;
					const rate = (loaded - first) / Math.max(secs, 0.001) / 1e6;
					log(
						`${f.path}: ${Math.round((100 * loaded) / total)} % of ${gigabytes(total)} (${rate.toFixed(0)} MB/s)`
					);
				}
			});
			if (first < 0) log(`${f.path}: already here (${gigabytes(f.size)})`);
			else log(`${f.path}: done in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
		} catch (e) {
			log(`${f.path}: FAILED (${e instanceof Error ? e.message : String(e)})`);
			failed.push(f);
		}
	}
	return failed;
}
