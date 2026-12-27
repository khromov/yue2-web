// Settings, all from the environment (Bun reads .env itself). See README.md for the list.

import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { descriptor as gguf } from '../../src/lib/engines/webgpu-gguf/descriptor';
import type { ServerEngineId } from '../../src/lib/remote/protocol';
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

const split = (raw: string) =>
	raw
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);

function list(name: string, fallback: string): string[] {
	return split(env[name] ?? fallback);
}

function flag(name: string, fallback: boolean): boolean {
	const raw = env[name];
	if (raw === undefined || raw === '') return fallback;
	return !['0', 'false', 'no', 'off'].includes(raw.toLowerCase());
}

/** An engine's options, its default first (the order otherwise kept). */
const defaultFirst = <T extends { id: string; default?: boolean }>(opts: T[]) =>
	[...opts].sort((a, b) => Number(!!b.default) - Number(!!a.default)).map((o) => o.id);

/** Everything the WebGPU · GGUF engine runs: both models, each in every quantization. */
const ALL_MODELS = Object.fromEntries(
	Object.entries(gguf.models).map(([model, opts]) => [model, defaultFirst(opts ?? [])])
) as Partial<Record<ModelFamily, string[]>>;
const ALL_DECODERS = defaultFirst(gguf.decoders) as DecoderId[];

/**
 * ALLOW_MODELS: model:weights pairs (webgpu-gguf ids), the first of a model is its default;
 * unset or "all": every model in every quantization, the app's defaults first.
 */
export function allowedModels(raw: string | undefined): Partial<Record<ModelFamily, string[]>> {
	const pairs = split(raw ?? '');
	if (!pairs.length || pairs.includes('all')) return structuredClone(ALL_MODELS);
	const out: Partial<Record<ModelFamily, string[]>> = {};
	for (const pair of pairs) {
		const [model, weights] = pair.split(':') as [ModelFamily, string | undefined];
		const files = GGUF[model] as Record<string, unknown> | undefined;
		if (!files || !weights || !files[weights]) {
			const known = Object.entries(GGUF)
				.flatMap(([m, w]) => Object.keys(w).map((k) => `${m}:${k}`))
				.join(', ');
			throw new Error(`ALLOW_MODELS: unknown “${pair}” (known: ${known}).`);
		}
		const allowed = (out[model] ??= []);
		if (!allowed.includes(weights)) allowed.push(weights);
	}
	return out;
}

/** ALLOW_DECODERS: decoder ids, the first is the default; unset or "all": all, the app's first. */
export function allowedDecoders(raw: string | undefined): DecoderId[] {
	const ids = split(raw ?? '');
	if (!ids.length || ids.includes('all')) return [...ALL_DECODERS];
	const out = [...new Set(ids)] as DecoderId[];
	for (const d of out) {
		if (!Object.hasOwn(GGUF_DECODERS, d))
			throw new Error(
				`ALLOW_DECODERS: unknown “${d}” (known: ${Object.keys(GGUF_DECODERS).join(', ')}).`
			);
	}
	return out;
}

/** The Mac app, on Metal, or elsewhere the command line's program, on Vulkan. Both have a mode `engine`. */
const BLOOD_PROGRAM =
	process.platform === 'darwin' ? 'yue2-app' : process.platform === 'win32' ? 'yue2.exe' : 'yue2';

/** ENGINE: what runs the jobs. */
export function engineId(raw: string | undefined): ServerEngineId {
	const id = raw?.trim() || 'webgpu';
	if (id !== 'webgpu' && id !== 'blood')
		throw new Error(`ENGINE must be webgpu or blood, not “${id}”.`);
	return id;
}

/** A person's own server, for the pages of this machine: see LOCAL in README.md. */
const local = flag('LOCAL', false);

export const config = {
	port: int('PORT', 8787, 0, 65535),
	local,
	host: env.HOST || (local ? '127.0.0.1' : '0.0.0.0'),
	/**
	 * Origins allowed to call the API (CORS); "*" allows any, "local" the pages of this machine.
	 * That of the server's own pages (SERVE_SITE) always is.
	 * With "local" the server answers to its own names only, and to those of the origins listed
	 * here: see hostAllowed in origin.ts.
	 */
	corsOrigins: list('CORS_ORIGINS', local ? 'local' : '*'),
	/** The app's own WebGPU engine on Dawn (runner.ts), or the Blood engine (blood-host.ts). */
	engine: engineId(env.ENGINE),
	/** The Blood engine's program, by default where blood/README.md builds it: see `BLOOD_PROGRAM`. */
	bloodApp: resolve(env.BLOOD_APP || join(import.meta.dir, '../../blood/out', BLOOD_PROGRAM)),
	/** A build of the site to serve beside the API, or null. */
	serveSite: env.SERVE_SITE ? resolve(env.SERVE_SITE) : null,
	/** Largest request. 1 MB holds every job of the page and the studio with room to spare. */
	maxBodyBytes: int('MAX_BODY_MB', 1, 1, 1024) * (1 << 20),
	/** Largest sound to take apart: the longest song in 32-bit floats, and what is heard around it. */
	maxSoundBytes: (int('MAX_DURATION_S', 480, 1, 3600) + 10) * 48000 * 2 * 4,
	/** Reverse proxies in front of the server: the client IP is the X-Forwarded-For entry that
	 *  many hops from the end. 0 = use the TCP peer and ignore the header. */
	trustProxy: int('TRUST_PROXY', 0, 0, 10),
	maxQueue: int('MAX_QUEUE', 20, 1),
	/** Proof-of-work difficulty: 2^bits hashes a job (18: about a second in a browser). */
	powBits: int('POW_BITS', 18, 0, 32),
	powTtlMs: int('POW_TTL_S', 300, 10) * 1000,
	/** HMAC key of the challenges; a random one per start unless set (several replicas). */
	powSecret: env.POW_SECRET || crypto.randomUUID(),
	models: allowedModels(env.ALLOW_MODELS),
	decoders: allowedDecoders(env.ALLOW_DECODERS),
	allowMock: flag('ALLOW_MOCK', false),
	// What one job may take of the GPU; a request past a limit is held to it (request.ts). The
	// length and steps default to the page's own limits, the score's budget and retries to the
	// app's default preset (a 24,576-token score written 9 times would hold the GPU for long).
	maxDuration: int('MAX_DURATION_S', 480, 1, 3600),
	maxSteps: int('MAX_STEPS', 200, 1, 200),
	maxScoreTokens: int('MAX_SCORE_TOKENS', 6144, 1, 24576),
	maxPlanRetries: int('MAX_PLAN_RETRIES', 2, 0, 8),
	/** Model files, laid out as <repo>/<path> (the same layout as a local mirror). */
	modelsDir: resolve(env.MODELS_DIR || 'models'),
	/** Download model files from this mirror (<base>/<repo>/<path>) instead of Hugging Face. */
	modelsBase: env.MODELS_BASE?.replace(/\/+$/, '') || null,
	/** Download every allowed model file when the GPU process starts, not at the first job. */
	prefetch: flag('PREFETCH', true),
	resultsDir: resolve(env.RESULTS_DIR || join(tmpdir(), 'yue2-results')),
	/** The person chose none: the folder is the server's own to close to others. */
	ownResultsDir: !env.RESULTS_DIR,
	/** How long a finished job's result (and its sound) stays downloadable. */
	resultTtlMs: int('RESULT_TTL_S', 900, 10) * 1000,
	/** A queued or running job nobody has listened to for this long is cancelled. */
	abandonMs: int('ABANDON_S', 60, 5) * 1000,
	/** A job running longer than this is stopped (the GPU process is restarted). */
	jobTimeoutMs: int('JOB_TIMEOUT_S', 2700, 60) * 1000,
	/** Extra Dawn toggles for navigator.gpu, e.g. "backend=vulkan" (comma-separated). */
	dawnFlags: list('DAWN_FLAGS', '')
};

export type Config = typeof config;
