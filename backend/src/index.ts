// yue2 remote server: makes songs for pages whose own GPU can't, and does the studio's jobs, with
// the app's own engine on the server's GPU (runner.ts) or with Blood (blood-host.ts). One GPU, one
// job at a time, a queue in front, one unfinished job per client IP, a proof of work per job. The
// API is described in src/lib/remote/protocol.ts.

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type {
	ApiError,
	ApiErrorCode,
	RemoteEvent,
	RemoteInfo
} from '../../src/lib/remote/protocol';
import { NATIVE_SPLITTERS } from '../../src/lib/studio/separation/native';
import { BloodHost } from './blood-host';
import { config } from './config';
import type { EngineHost } from './engine-host';
import { clientIp, ipKey, isLocalClient } from './ip';
import { Jobs, isTerminal } from './jobs';
import { fetchModels, modelFiles, useModelsDir } from './models';
import { hostAllowed, originAllowed } from './origin';
import { Pow } from './pow';
import { parseJob, runsMock } from './request';
import {
	MIX_F32,
	isJobFile,
	makeFolder,
	openResults,
	removeFolder,
	type ResultPart
} from './results';
import { RunnerHost } from './runner-host';
import { Site } from './site';
import { BadSound, Gate, receiveSound } from './sounds';

const SSE_PING_MS = 15_000;
const MAX_STREAMS_PER_JOB = 4;
const SWEEP_MS = 10_000;
/**
 * How long a page that wants the memory back waits for a job that still has it. One that was
 * cancelled is over by then, however it goes (engine-host.ts: CANCEL_GRACE_MS).
 */
const RELEASE_WAIT_MS = 25_000;

// Songs of an earlier run are gone with its jobs (only files named as this server names them)
await openResults(config.resultsDir, config.ownResultsDir);
for (const f of await readdir(config.resultsDir))
	if (isJobFile(f)) await removeFolder(join(config.resultsDir, f));

const site = config.serveSite ? await Site.open(config.serveSite) : null;

/** ENGINE=blood: its program, the model files found and fetched by this process. */
async function bloodHost(): Promise<EngineHost> {
	if (!(await Bun.file(config.bloodApp).exists()))
		throw new Error(
			`BLOOD_APP: no program at ${config.bloodApp}. Build it (blood/README.md) or say where it is.`
		);
	useModelsDir(config);
	const host = new BloodHost(config);
	const splitters = host.tools.splitters.map((s) => NATIVE_SPLITTERS[s]!);
	if (config.prefetch)
		void fetchModels([...modelFiles(config), ...splitters], (m) =>
			console.log(`prefetch ${m}`)
		).then((failed) =>
			console.log(
				failed.length
					? `prefetch: ${failed.length} file(s) failed; a job needing them downloads them again.`
					: 'prefetch done: all model files are here'
			)
		);
	return host;
}

const runnerPath = join(
	import.meta.dir,
	import.meta.path.endsWith('.ts') ? 'runner.ts' : 'runner.js'
);
const runner = config.engine === 'blood' ? await bloodHost() : new RunnerHost(runnerPath);
runner.start();
const jobs = new Jobs(runner, config);
const pow = new Pow(config.powSecret, config.powBits, config.powTtlMs);
setInterval(() => {
	jobs.sweep();
	pow.sweep();
}, SWEEP_MS);

// ------------------------------------------------------------------------------------ CORS

const anyOrigin = config.corsOrigins.includes('*');
const access = { origins: config.corsOrigins, local: config.local, site: site !== null };
const allowed = (req: Request) => hostAllowed(req, access) && originAllowed(req, access);

function cors(req: Request): Record<string, string> {
	const origin = req.headers.get('origin');
	if (!origin || !allowed(req)) return {};
	return anyOrigin
		? { 'Access-Control-Allow-Origin': '*' }
		: { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
}

function preflight(req: Request): Response {
	return new Response(null, {
		status: 204,
		headers: {
			...cors(req),
			'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
			'Access-Control-Allow-Headers': 'Content-Type, Last-Event-ID',
			'Access-Control-Max-Age': '86400'
		}
	});
}

function json(req: Request, body: unknown, status = 200): Response {
	return Response.json(body, {
		status,
		headers: { ...cors(req), 'Cache-Control': 'no-store' }
	});
}

function fail(req: Request, status: number, code: ApiErrorCode, error: string): Response {
	return json(req, { error, code } satisfies ApiError, status);
}

/** The answer to a request for this machine under a name that isn't its own; null when it is. */
function wrongHost(req: Request): Response | null {
	if (hostAllowed(req, access)) return null;
	const error = `This server does not go by the name "${req.headers.get('host')}". On its own machine it is http://localhost:${config.port}. If the name is right, add this server's own address (https://api.example.com, say) to CORS_ORIGINS, beside the origins of its pages.`;
	return fail(req, 403, 'forbidden', error);
}

type Handler = (req: Bun.BunRequest, server: Bun.Server<undefined>) => Response | Promise<Response>;

/** A route's methods, with the CORS preflight and the checks of host and origin. */
function route(methods: Record<string, Handler>): Record<string, Handler> {
	const out: Record<string, Handler> = { OPTIONS: (req) => preflight(req) };
	for (const [m, h] of Object.entries(methods)) {
		out[m] = async (req, server) => {
			const wrong = wrongHost(req);
			if (wrong) return wrong;
			if (!allowed(req)) return fail(req, 403, 'forbidden', 'This origin may not use this server.');
			try {
				return await h(req, server);
			} catch (e) {
				console.error(`${req.method} ${new URL(req.url).pathname} failed:`, e);
				return json(req, { error: 'The server failed.', code: 'bad-request' }, 500);
			}
		};
	}
	return out;
}

// ------------------------------------------------------------------------------------ routes

/** A client on this machine, whom the one-job rule leaves alone (ip.ts). */
function isLocal(req: Request, server: Bun.Server<undefined>): boolean {
	const ip = clientIp(req, server.requestIP(req)?.address ?? null, config.trustProxy);
	return ip !== null && isLocalClient(req, ip, config.trustProxy);
}

/** This machine is a person's own (LOCAL), and it is that person who asks. */
const isOwner = (req: Request, server: Bun.Server<undefined>) =>
	config.local && isLocal(req, server);

function info(req: Request, server: Bun.Server<undefined>): RemoteInfo {
	return {
		...jobs.stats,
		maxQueue: config.maxQueue,
		gpu: runner.gpu,
		models: config.models,
		decoders: config.decoders,
		mock: runsMock(config),
		maxDuration: config.maxDuration,
		maxSteps: config.maxSteps,
		engine: config.engine,
		kinds: [
			'plan',
			'generate',
			'music',
			'render',
			...(runner.tools.splitters.length ? (['split'] as const) : [])
		],
		emphasis: true,
		...(runner.tools.splitters.length && { splitters: runner.tools.splitters }),
		...(runner.tools.hears && { hears: true }),
		...(runner.fallback && { fallback: runner.fallback }),
		local: isOwner(req, server)
	};
}

/** The body of a request; null: it has more bytes than `most`. */
async function textOf(req: Request, most: number): Promise<string | null> {
	if (Number(req.headers.get('content-length') ?? 0) > most) return null;
	const parts: Uint8Array[] = [];
	let bytes = 0;
	for await (const part of (req.body ?? []) as AsyncIterable<Uint8Array>) {
		bytes += part.byteLength;
		if (bytes > most) return null;
		parts.push(part);
	}
	return Buffer.concat(parts).toString();
}

async function createJob(req: Bun.BunRequest, server: Bun.Server<undefined>): Promise<Response> {
	let body: unknown;
	const text = await textOf(req, config.maxBodyBytes);
	if (text === null) return fail(req, 413, 'bad-request', 'The request is too long.');
	try {
		body = JSON.parse(text);
	} catch {
		return fail(req, 400, 'bad-request', 'The body is not JSON.');
	}
	if (!isOwner(req, server)) {
		const p = (body as { pow?: { challenge?: unknown; nonce?: unknown } } | null)?.pow;
		const powProblem = pow.redeem(p?.challenge, p?.nonce);
		if (powProblem) return fail(req, 403, 'pow', powProblem);
	}
	const spec = parseJob(body, config);
	if ('code' in spec)
		return fail(req, spec.code === 'not-offered' ? 422 : 400, spec.code, spec.error);
	return queued(req, jobs.add(clientOf(req, server), spec));
}

/** Whom a job counts against: a client on this machine may queue several, everyone else one. */
function clientOf(req: Request, server: Bun.Server<undefined>): string | null {
	const ip = clientIp(req, server.requestIP(req)?.address ?? null, config.trustProxy) ?? 'unknown';
	return isLocal(req, server) ? null : ipKey(ip);
}

/** The answer to who has to wait before asking for more. */
function busy(req: Request, why: 'ip-busy' | 'queue-full'): Response {
	return why === 'ip-busy'
		? fail(req, 429, 'ip-busy', 'You already have a song on this server: one at a time.')
		: fail(req, 503, 'queue-full', 'The queue is full. Try again in a few minutes.');
}

function queued(req: Request, job: ReturnType<Jobs['add']>): Response {
	if (typeof job === 'string') return busy(req, job);
	return json(req, { id: job.id, ahead: job.queue.ahead }, 201);
}

/** The proof of work of a request whose body is a sound; null: it is there, or not needed. */
function noProof(req: Request, server: Bun.Server<undefined>): Response | null {
	if (isOwner(req, server)) return null;
	const q = new URL(req.url).searchParams;
	const problem = pow.redeem(q.get('challenge') ?? undefined, q.get('nonce') ?? undefined);
	return problem ? fail(req, 403, 'pow', problem) : null;
}

/** Runs `work` in a folder for the sound of a request, which goes when it fails. */
async function withSound(
	req: Request,
	limits: { most: number; each: number },
	work: (sound: string, folder: string, id: string) => Promise<Response>
): Promise<Response> {
	const id = crypto.randomUUID();
	const folder = join(config.resultsDir, id);
	let kept = false;
	try {
		await makeFolder(folder);
		const sound = join(folder, MIX_F32);
		await receiveSound(req, sound, limits);
		const answer = await work(sound, folder, id);
		kept = answer.status === 201;
		return answer;
	} catch (e) {
		if (e instanceof BadSound) return fail(req, e.status, 'bad-request', e.message);
		throw e;
	} finally {
		// a job's folder is the job's
		if (!kept) await removeFolder(folder);
	}
}

/** A sound to take apart, as the body of the request. */
async function createSplit(req: Request, server: Bun.Server<undefined>): Promise<Response> {
	const asked = new URL(req.url).searchParams.get('splitter');
	const splitter = runner.tools.splitters.find((s) => s === asked);
	if (!splitter) return fail(req, 422, 'not-offered', 'This server has no such splitter.');
	const no = noProof(req, server);
	if (no) return no;
	const client = clientOf(req, server);
	// before a hundred megabytes are sent for nothing
	const leave = jobs.expect(client);
	if (typeof leave === 'string') return busy(req, leave);
	server.timeout(req, 0);
	try {
		return await withSound(req, { most: config.maxSoundBytes, each: 8 }, async (audio, _, id) => {
			// nobody would learn the job's id, to stop it
			if (req.signal.aborted) throw new BadSound('The page has gone.');
			leave();
			return queued(req, jobs.add(client, { kind: 'split', splitter, audio }, id));
		});
	} finally {
		leave();
	}
}

/** What the note finder hears at, in one channel. */
const HEAR_RATE = 16_000;
/** The studio listens to one sound after the other; there may be two people at an address. */
const hearing = new Gate(2, config.maxQueue);

/** How high a sound is: answered at once, whatever the GPU is at. */
async function hear(req: Request, server: Bun.Server<undefined>): Promise<Response> {
	if (!runner.tools.hears)
		return fail(req, 422, 'not-offered', 'This server doesn’t look for notes.');
	const no = noProof(req, server);
	if (no) return no;
	const leave = hearing.enter(clientOf(req, server));
	if (typeof leave === 'string') return busy(req, leave);
	server.timeout(req, 0);
	const most = (config.maxSoundBytes / (48000 * 2)) * HEAR_RATE;
	try {
		return await withSound(req, { most, each: 4 }, async (sound, folder) => {
			const heard = join(folder, 'heard.f32');
			await runner.hear(sound, heard, req.signal);
			// read before the folder goes
			return new Response(await Bun.file(heard).arrayBuffer(), {
				headers: {
					...cors(req),
					'Content-Type': 'application/octet-stream',
					'Cache-Control': 'no-store'
				}
			});
		});
	} finally {
		leave();
	}
}

function events(
	req: Bun.BunRequest<'/api/jobs/:id/events'>,
	server: Bun.Server<undefined>
): Response {
	const job = jobs.find(req.params.id);
	if (!job) return fail(req, 404, 'not-found', 'No such job (it may have expired).');
	// a page needs one stream (two while a dropped one is noticed): more only hold sockets open
	if (job.listening >= MAX_STREAMS_PER_JOB)
		return fail(req, 429, 'bad-request', 'Too many event streams for this job.');
	// a stream stays open for the whole run: no idle timeout
	server.timeout(req, 0);
	const raw = new URL(req.url).searchParams.get('after') ?? req.headers.get('last-event-id');
	const after = raw !== null && /^\d+$/.test(raw) ? Number(raw) : -1;
	const enc = new TextEncoder();
	let close = () => {};
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			let open = true;
			const write = (s: string) => {
				if (!open) return;
				try {
					controller.enqueue(enc.encode(s));
				} catch {
					close();
				}
			};
			let unsubscribe = () => {};
			const ping = setInterval(() => write(': ping\n\n'), SSE_PING_MS);
			close = () => {
				if (!open) return;
				open = false;
				clearInterval(ping);
				unsubscribe();
				try {
					controller.close();
				} catch {
					/* already closed */
				}
			};
			write('retry: 2000\n\n');
			let ended = false;
			const send = (seq: number | null, event: RemoteEvent) => {
				write(`${seq !== null ? `id: ${seq}\n` : ''}data: ${JSON.stringify(event)}\n\n`);
				if (isTerminal(event)) ended = true;
			};
			unsubscribe = job.subscribe(after, (seq, event) => {
				send(seq, event);
				if (ended) close();
			});
			// a finished job has nothing more to say (its end may lie before `after`)
			if (ended || job.finished) close();
		},
		cancel() {
			close();
		}
	});
	req.signal.addEventListener('abort', () => close(), { once: true });
	return new Response(stream, {
		headers: {
			...cors(req),
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache, no-transform',
			'X-Accel-Buffering': 'no'
		}
	});
}

/** What a finished job left to download: a song's WAV, a render's raw sound or its latents. */
function result(req: Bun.BunRequest, id: string, what: ResultPart): Response {
	const file = jobs.find(id)?.file(what);
	if (!file)
		return fail(req, 404, 'not-found', 'No such sound (it is not ready, or it has expired).');
	return new Response(Bun.file(file.path), {
		headers: { ...cors(req), 'Content-Type': file.type, 'Cache-Control': 'private, no-store' }
	});
}

const server = Bun.serve({
	port: config.port,
	hostname: config.host,
	// every route that reads a body has a limit of its own, and says so. Bun's own would cut in without a word a page
	// can read, and Chrome then waits for ever
	maxRequestBodySize: Number.MAX_SAFE_INTEGER,
	routes: {
		'/healthz': {
			GET: (req) =>
				wrongHost(req) ??
				Response.json(
					{
						ok: runner.up,
						gpu: runner.gpu,
						// WebGPU fell back to a CPU driver: up, but far too slow for songs
						cpu: runner.cpu,
						error: runner.gpuError,
						...jobs.stats
					},
					{ status: runner.up ? 200 : 503 }
				)
		},
		'/api/info': route({ GET: (req, server) => json(req, info(req, server)) }),
		'/api/challenge': route({
			// the owner's is solved by the first try, and not looked at
			GET: (req, server) =>
				json(req, isOwner(req, server) ? { challenge: 'none', bits: 0 } : pow.issue())
		}),
		'/api/release': route({
			POST: async (req, server) => {
				if (!isOwner(req, server))
					return fail(req, 403, 'forbidden', 'Only a page on this machine may do that.');
				// it may have to wait for a job's end: no idle timeout
				server.timeout(req, 0);
				const status = await Promise.race([
					runner.release().then(() => 204),
					Bun.sleep(RELEASE_WAIT_MS).then(() => 202)
				]);
				return new Response(null, { status, headers: cors(req) });
			}
		}),
		'/api/jobs': route({ POST: createJob }),
		'/api/jobs/split': route({ POST: createSplit }),
		'/api/hear': route({ POST: hear }),
		'/api/jobs/:id/stems/:kind': route({
			GET: (req) => {
				const { id, kind } = (req as Bun.BunRequest<'/api/jobs/:id/stems/:kind'>).params;
				return result(req, id, kind as ResultPart);
			}
		}),
		'/api/jobs/:id': route({
			DELETE: (req) => {
				const { id } = (req as Bun.BunRequest<'/api/jobs/:id'>).params;
				return jobs.cancel(id) || jobs.forget(id)
					? new Response(null, { status: 204, headers: cors(req) })
					: fail(req, 404, 'not-found', 'No such job.');
			}
		}),
		'/api/jobs/:id/events': route({
			GET: (req, server) => events(req as Bun.BunRequest<'/api/jobs/:id/events'>, server)
		}),
		'/api/jobs/:id/audio': route({
			GET: (req) => result(req, (req as Bun.BunRequest<'/api/jobs/:id/audio'>).params.id, 'audio')
		}),
		'/api/jobs/:id/latents': route({
			GET: (req) =>
				result(req, (req as Bun.BunRequest<'/api/jobs/:id/latents'>).params.id, 'latents')
		})
	},
	fetch(req) {
		if (req.method === 'OPTIONS') return preflight(req);
		const wrong = wrongHost(req);
		if (wrong) return wrong;
		const page = req.method === 'GET' || req.method === 'HEAD';
		if (site && page && !new URL(req.url).pathname.startsWith('/api/')) return site.serve(req);
		return fail(req, 404, 'not-found', 'Not found.');
	}
});

console.log(
	`yue2 server on http://${server.hostname}:${server.port} · models ${JSON.stringify(config.models)}` +
		` · decoders ${config.decoders.join(', ')} · queue ${config.maxQueue} · PoW ${config.powBits} bits` +
		` · engine ${config.engine}${site ? ` · site ${config.serveSite}` : ''}`
);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
	process.on(sig, () => {
		runner.stop();
		void server.stop(true);
		process.exit(0);
	});
}
