// What the Blood engine's server needs on disk, for the tests: a program that is the stand-in
// (stub-blood.ts), and model files of the right names and sizes with nothing in them.

import { mkdtempSync, rmSync } from 'node:fs';
import { chmod, copyFile, link, mkdir, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NATIVE_SPLITTERS } from '../../../src/lib/studio/separation/native';
import { GGUF, GGUF_DECODERS, TOKENIZER } from '../../../src/lib/yue2/models';

const REAL = join(import.meta.dir, '../../models');

/** The stand-in as a program, built once for all tests of a run. */
let built: string | null = null;
function stubProgram(stub: string): string {
	if (built) return built;
	const to = join(mkdtempSync(join(tmpdir(), 'yue2-stub-')), 'yue2-app.exe');
	const ran = Bun.spawnSync([process.execPath, 'build', '--compile', stub, '--outfile', to]);
	if (ran.exitCode !== 0) throw new Error(ran.stderr.toString());
	process.on('exit', () => rmSync(dirname(to), { recursive: true, force: true }));
	return (built = to);
}

/**
 * Fill `dir`; returns its program, which notes its orders in `dir`/orders, and its models folder
 * (one model, two decoders, the splitter, the tokenizer).
 */
export async function bloodSetup(dir: string): Promise<{ bloodApp: string; modelsDir: string }> {
	const bloodApp = join(dir, process.platform === 'win32' ? 'yue2-app.exe' : 'yue2-app');
	const stub = join(import.meta.dir, 'stub-blood.ts');
	if (process.platform === 'win32') {
		// no scripts that start like programs there: a real one, which can be stopped like the engine
		await link(stubProgram(stub), bloodApp);
	} else {
		const env = `STUB_LOG='${join(dir, 'orders')}'`;
		await writeFile(bloodApp, `#!/bin/sh\n${env} exec '${process.execPath}' '${stub}' "$@"\n`);
		await chmod(bloodApp, 0o755);
	}
	const modelsDir = join(dir, 'models');
	for (const f of [
		GGUF['ftw-4.6b'].Q6_K,
		GGUF_DECODERS['rs-x3-v2'],
		GGUF_DECODERS['map-vae'],
		NATIVE_SPLITTERS['bs-roformer-sw']!
	]) {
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
