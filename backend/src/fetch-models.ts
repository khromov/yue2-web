// Downloads the model files this server runs (ALLOW_MODELS, ALLOW_DECODERS, the tokenizer, and with
// ENGINE=blood the splitter) into MODELS_DIR, resuming partial ones and checking the sizes of those already there, then exits:
// before the first start, or to fill a Docker volume. No GPU needed. (The server does the same
// at start, in the background, unless PREFETCH=0.)
//
//   bun run server:models                        (from the repository root)
//   bun run fetch-models                         (from backend/)
//   docker run --rm -v yue2-models:/models yue2-server bun dist/fetch-models.js
//
// Exit code 0 when every file is complete.

import { NATIVE_SPLITTERS } from '../../src/lib/studio/separation/native';
import { config } from './config';
import { fetchModels, gigabytes, modelFiles, useModelsDir } from './models';

useModelsDir(config);
// only Blood has a splitter; it needs a library that may be built later
const splitters = config.engine === 'blood' ? Object.values(NATIVE_SPLITTERS) : [];
const files = [...modelFiles(config), ...splitters];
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
