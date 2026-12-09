// Settings, all from the environment (Bun reads .env itself). See README.md for the list.

import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DecoderId, ModelFamily } from '../../src/lib/yue2/backend';
import { GGUF, GGUF_DECODERS } from '../../src/lib/yue2/models';

const env = process.env;

function int(name: string, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
	const raw = env[name];
	if (raw === undefined || raw === '') return fallback;
	const n = Number(raw);
	if (!Number.isInteger(n) || n < min || n > max)
		throw new Error(`${name} must be a whole number from ${min} to ${max}, not “${raw}”.`);
	return n;
}

function list(name: string, fallback: string): string[] {
	return (env[name] ?? fallback)
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

function flag(name: string, fallback: boolean): boolean {
	const raw = env[name];
	if (raw === undefined || raw === '') return fallback;
	return !['0', 'false', 'no', 'off'].includes(raw.toLowerCase());
}

/** ALLOW_MODELS: model:weights pairs (webgpu-gguf ids), the first of a model is its default. */
function models(): Partial<Record<ModelFamily, string[]>> {
	const out: Partial<Record<ModelFamily, string[]>> = {};
	for (const pair of list('ALLOW_MODELS', 'ftw-4.6b:Q6_K')) {
		const [model, weights] = pair.split(':') as [ModelFamily, string | undefined];
		const files = GGUF[model] as Record<string, unknown> | undefined;
		if (!files || !weights || !files[weights]) {
			const known = Object.entries(GGUF)
				.flatMap(([m, w]) => Object.keys(w).map((k) => `${m}:${k}`))
				.join(', ');
			throw new Error(`ALLOW_MODELS: unknown “${pair}” (known: ${known}).`);
		}
		(out[model] ??= []).push(weights);
	}
	return out;
}

function decoders(): DecoderId[] {
	const out = list('ALLOW_DECODERS', 'rs-x3-v1') as DecoderId[];
	for (const d of out) {
		if (!Object.hasOwn(GGUF_DECODERS, d))
			throw new Error(
				`ALLOW_DECODERS: unknown “${d}” (known: ${Object.keys(GGUF_DECODERS).join(', ')}).`
			);
	}
	if (!out.length) throw new Error('ALLOW_DECODERS lists no decoder.');
	return out;
}

export const config = {
	port: int('PORT', 8787, 0, 65535),
	host: env.HOST || '0.0.0.0',
	/** Origins allowed to call the API (CORS); "*" allows any. */
	corsOrigins: list('CORS_ORIGINS', '*'),
	/** Reverse proxies in front of the server: the client IP is the X-Forwarded-For entry that
	 *  many hops from the end. 0 = use the TCP peer and ignore the header. */
	trustProxy: int('TRUST_PROXY', 0, 0, 10),
	maxQueue: int('MAX_QUEUE', 20, 1),
	powBits: int('POW_BITS', 20, 0, 32),
	powTtlMs: int('POW_TTL_S', 300, 10) * 1000,
	/** HMAC key of the challenges; a random one per start unless set (several replicas). */
	powSecret: env.POW_SECRET || crypto.randomUUID(),
	models: models(),
	decoders: decoders(),
	allowMock: flag('ALLOW_MOCK', false),
	maxDuration: int('MAX_DURATION_S', 300, 1, 3600),
	maxSteps: int('MAX_STEPS', 100, 1, 200),
	/** Model files, laid out as <repo>/<path> (the same layout as a local mirror). */
	modelsDir: resolve(env.MODELS_DIR || 'models'),
	/** Download model files from this mirror (<base>/<repo>/<path>) instead of Hugging Face. */
	modelsBase: env.MODELS_BASE?.replace(/\/+$/, '') || null,
	/** Download every allowed model file when the GPU process starts, not at the first job. */
	prefetch: flag('PREFETCH', true),
	resultsDir: resolve(env.RESULTS_DIR || join(tmpdir(), 'yue2-results')),
	/** How long a finished job's result (and WAV) stays downloadable. */
	resultTtlMs: int('RESULT_TTL_S', 900, 10) * 1000,
	/** A queued or running job nobody has listened to for this long is cancelled. */
	abandonMs: int('ABANDON_S', 60, 5) * 1000,
	/** A job running longer than this is stopped (the GPU process is restarted). */
	jobTimeoutMs: int('JOB_TIMEOUT_S', 2700, 60) * 1000,
	/** Extra Dawn toggles for navigator.gpu, e.g. "backend=vulkan" (comma-separated). */
	dawnFlags: list('DAWN_FLAGS', '')
};

export type Config = typeof config;
