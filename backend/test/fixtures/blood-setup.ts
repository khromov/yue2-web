// What the Blood engine's server needs on disk, for the tests: a program that is the stand-in
// (stub-blood.ts), and model files of the right names and sizes with nothing in them.

import { chmod, copyFile, mkdir, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { GGUF, GGUF_DECODERS, TOKENIZER } from '../../../src/lib/yue2/models';

const REAL = join(import.meta.dir, '../../models');

/**
 * Fill `dir`; returns its program, which notes its orders in `dir`/orders, and its models folder
 * (one model, one decoder, the tokenizer).
 */
export async function bloodSetup(dir: string): Promise<{ bloodApp: string; modelsDir: string }> {
	const bloodApp = join(dir, 'yue2-app');
	const stub = join(import.meta.dir, 'stub-blood.ts');
	const env = `STUB_LOG='${join(dir, 'orders')}'`;
	await writeFile(bloodApp, `#!/bin/sh\n${env} exec '${process.execPath}' '${stub}' "$@"\n`);
	await chmod(bloodApp, 0o755);
	const modelsDir = join(dir, 'models');
	for (const f of [GGUF['ftw-4.6b'].Q6_K, GGUF_DECODERS['rs-x3-v2']]) {
		const path = join(modelsDir, f.repo, f.path);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, '');
		// a hole: it takes no room on the disk
		await truncate(path, f.size);
	}
	// the one file that is read; the server downloads it where it isn't there yet
	const tokenizer = join(modelsDir, TOKENIZER.repo, TOKENIZER.path);
	await mkdir(dirname(tokenizer), { recursive: true });
	await copyFile(join(REAL, TOKENIZER.repo, TOKENIZER.path), tokenizer).catch(() => {});
	return { bloodApp, modelsDir };
}
