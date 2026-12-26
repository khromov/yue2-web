// Where things are, and which models there are to test with. Everything here can be moved with an
// environment variable; README.md lists them.

import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const env = process.env;

export const PARITY = resolve(import.meta.dirname, '..');
export const ROOT = resolve(PARITY, '../..');
/** Builds, inputs, goldens and failed runs: ignored by git, safe to delete. */
export const CACHE = resolve(env.YUE2_PARITY_CACHE ?? join(PARITY, '.cache'));
export const BASELINES = resolve(env.YUE2_PARITY_BASELINES ?? join(PARITY, 'baselines'));
export const VENDOR = join(ROOT, 'vendor/Ruach_Studio');
/** The C++ engine's source. Read only. */
export const REFERENCE_SOURCE = join(VENDOR, 'build');
/** An existing build of the reference to use instead of the suite's own. */
export const REFERENCE_BUILD = env.YUE2_REFERENCE_BUILD;
export const TRACED_BUILD = env.YUE2_TRACED_BUILD;
export const KERNEL_HEADER = join(ROOT, 'blood/kernels/ggml/ggml-metal-impl.h');
export const PUSH_CONSTANTS_HEADER = join(
	REFERENCE_SOURCE,
	'ggml/src/ggml-vulkan/ggml-vulkan-push-constants.h'
);
export const DEFAULT_CANDIDATE = env.YUE2_CANDIDATE ?? join(ROOT, 'blood/out/yue2');

export type ModelId = '3b' | '4.6b';

export interface Model {
	id: ModelId;
	title: string;
	backbone: string;
	vae: string;
}

const models3b = join(ROOT, '../yue2-models/Serveurperso/YuE2-GGUF');
const models46b = join(REFERENCE_SOURCE, 'models');

export const MODELS: Record<ModelId, Model> = {
	'3b': {
		id: '3b',
		title: 'YuE2-3B Q6_K, m-a-p decoder',
		backbone: resolve(env.YUE2_3B ?? join(models3b, 'YuE2-3B-Q6_K.gguf')),
		vae: resolve(env.YUE2_3B_VAE ?? join(models3b, 'YuE2-Vae-F32.gguf'))
	},
	'4.6b': {
		id: '4.6b',
		title: 'YuE2-RS-FTW-4.6B Q8_0, RS x3 decoder',
		backbone: resolve(env.YUE2_46B ?? join(models46b, 'YuE2-RS-FTW-4.6B-Q8_0.gguf')),
		vae: resolve(env.YUE2_46B_VAE ?? join(models46b, 'VAE-RS/YuE2-VAE-RS-x3_v1-F32.gguf'))
	}
};

/** What stands for a model file in a cache key: hashing gigabytes at every run would cost too much. */
export function fileStamp(path: string): string {
	const s = statSync(path);
	return `${s.size}@${Math.round(s.mtimeMs)}`;
}

export function missingFiles(paths: string[]): string[] {
	return paths.filter((p) => !existsSync(p));
}

/** What chooses the GPU or its driver: the reference, vulkaninfo and the candidate must agree on these. */
const CHOOSES_GPU = new Set([
	'MESA_VK_DEVICE_SELECT',
	'MESA_VK_DEVICE_SELECT_FORCE_DEFAULT_DEVICE',
	'VK_DRIVER_FILES',
	'VK_ICD_FILENAMES',
	'VK_ADD_DRIVER_FILES',
	'VK_LOADER_DRIVERS_SELECT',
	'VK_LOADER_DRIVERS_DISABLE'
]);

/**
 * The environment without the switches that change what ggml and the engine compute. What chooses
 * the GPU stays: the candidate keeps its whole environment, and would otherwise run on another GPU
 * than the reference it is compared with.
 */
export function cleanEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
	const kept = Object.entries(process.env).filter(
		([name]) => CHOOSES_GPU.has(name) || !/^(GGML|YUE2|MTL|METAL|RADV|MESA|VK)_/.test(name)
	);
	return { ...Object.fromEntries(kept), ...extra };
}

/** An error whose message is all the user needs: printed without a stack. */
export class UserError extends Error {}

export async function main(run: () => Promise<number>): Promise<void> {
	try {
		process.exitCode = await run();
	} catch (e) {
		if (!(e instanceof UserError) && !isArgsError(e)) throw e;
		process.stderr.write(`${e.message}\n`);
		process.exitCode = 2;
	}
}

function isArgsError(e: unknown): e is Error {
	return e instanceof Error && String((e as { code?: string }).code).startsWith('ERR_PARSE_ARGS');
}
