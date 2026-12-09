// Downloads the model files this server runs (ALLOW_MODELS, ALLOW_DECODERS and the tokenizer) into
// MODELS_DIR, resuming partial ones and checking the sizes of those already there, then exits:
// before the first start, or to fill a Docker volume. No GPU needed. (The server does the same
// at start, in the background, unless PREFETCH=0.)
//
//   npm run server:models                        (from the repository root)
//   bun run fetch-models                         (from backend/)
//   docker run --rm -v yue2-models:/models yue2-server bun dist/fetch-models.js
//
// Exit code 0 when every file is complete.

import { config } from './config';
import { fetchModels, gigabytes, modelFiles, useModelsDir } from './models';

useModelsDir(config);
const files = modelFiles(config);
const total = files.reduce((sum, f) => sum + f.size, 0);
console.log(
	`${files.length} files, ${gigabytes(total)} in all, into ${config.modelsDir}` +
		` (from ${config.modelsBase ?? 'Hugging Face'})`
);
const failed = await fetchModels(files, (m) => console.log(`  ${m}`));
if (failed.length) {
	console.error(`${failed.length} file(s) failed: run it again to resume.`);
	process.exit(1);
}
console.log('All model files are here.');
