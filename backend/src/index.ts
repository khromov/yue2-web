// yue2 remote server: makes songs for pages whose own GPU can't, with the app's own engine on the
// server's GPU (runner.ts). One GPU, one job at a time, a queue in front, one unfinished job per
// client IP, a proof of work per job. The API is described in src/lib/remote/protocol.ts.

import { mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type {
	ApiError,
	ApiErrorCode,
	RemoteEvent,
	RemoteInfo
} from '../../src/lib/remote/protocol';
import { config } from './config';
import { clientIp, ipKey, isLocalClient } from './ip';
import { Jobs, isTerminal } from './jobs';
import { Pow } from './pow';
import { parseJob } from './request';
import { RunnerHost } from './runner-host';

const SSE_PING_MS = 15_000;
const MAX_STREAMS_PER_JOB = 4;
const SWEEP_MS = 10_000;

// Songs of an earlier run are gone with its jobs (only files named as this server names them)
await mkdir(config.resultsDir, { recursive: true });
for (const f of await readdir(config.resultsDir))
	if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.wav$/.test(f))
		await unlink(join(config.resultsDir, f)).catch(() => {});

const runnerPath = join(
	import.meta.dir,
	import.meta.path.endsWith('.ts') ? 'runner.ts' : 'runner.js'
);
const runner = new RunnerHost(runnerPath);
runner.start();
const jobs = new Jobs(runner, config);
const pow = new Pow(config.powSecret, config.powBits, config.powTtlMs);
setInterval(() => {
	jobs.sweep();
	pow.sweep();
}, SWEEP_MS);

// ------------------------------------------------------------------------------------ CORS

const anyOrigin = config.corsOrigins.includes('*');

function allowed(req: Request): boolean {
	const origin = req.headers.get('origin');
	return !origin || anyOrigin || config.corsOrigins.includes(origin);
}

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

type Handler = (req: Bun.BunRequest, server: Bun.Server<undefined>) => Response | Promise<Response>;

/** A route's methods, with the CORS preflight and the origin check. */
function route(methods: Record<string, Handler>): Record<string, Handler> {
	const out: Record<string, Handler> = { OPTIONS: (req) => preflight(req) };
	for (const [m, h] of Object.entries(methods)) {
		out[m] = async (req, server) => {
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

function info(): RemoteInfo {
	return {
		...jobs.stats,
		maxQueue: config.maxQueue,
		gpu: runner.gpu,
		models: config.models,
		decoders: config.decoders,
		mock: config.allowMock,
		maxDuration: config.maxDuration,
		maxSteps: config.maxSteps
	};
}

async function createJob(req: Bun.BunRequest, server: Bun.Server<undefined>): Promise<Response> {
	const ip = clientIp(req, server.requestIP(req)?.address ?? null, config.trustProxy) ?? 'unknown';
	let body: unknown;
	try {
		body = await req.json();
	} catch {
		return fail(req, 400, 'bad-request', 'The body is not JSON.');
	}
	const p = (body as { pow?: { challenge?: unknown; nonce?: unknown } } | null)?.pow;
	const powProblem = pow.redeem(p?.challenge, p?.nonce);
	if (powProblem) return fail(req, 403, 'pow', powProblem);
	const spec = parseJob(body, config);
	if ('code' in spec)
		return fail(req, spec.code === 'not-offered' ? 422 : 400, spec.code, spec.error);
	// a client on this machine (development) may queue several songs; everyone else one
	const client = isLocalClient(req, ip, config.trustProxy) ? null : ipKey(ip);
	const job = jobs.add(client, spec);
	if (job === 'ip-busy')
		return fail(req, 429, 'ip-busy', 'You already have a song on this server: one at a time.');
	if (job === 'queue-full')
		return fail(req, 503, 'queue-full', 'The queue is full. Try again in a few minutes.');
	return json(req, { id: job.id, ahead: job.queue.ahead }, 201);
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

function audio(req: Bun.BunRequest<'/api/jobs/:id/audio'>): Response {
	const job = jobs.find(req.params.id);
	if (!job?.wavPath) return fail(req, 404, 'not-found', 'No such song (it may have expired).');
	if (job.status !== 'done') return fail(req, 404, 'not-found', 'The song is not ready.');
	return new Response(Bun.file(job.wavPath), {
		headers: {
			...cors(req),
			'Content-Type': 'audio/wav',
			'Cache-Control': 'private, no-store'
		}
	});
}

const server = Bun.serve({
	port: config.port,
	hostname: config.host,
	maxRequestBodySize: 1 << 20,
	routes: {
		'/healthz': {
			GET: () =>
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
		'/api/info': route({ GET: (req) => json(req, info()) }),
		'/api/challenge': route({ GET: (req) => json(req, pow.issue()) }),
		'/api/jobs': route({ POST: createJob }),
		'/api/jobs/:id': route({
			DELETE: (req) =>
				jobs.cancel((req as Bun.BunRequest<'/api/jobs/:id'>).params.id)
					? new Response(null, { status: 204, headers: cors(req) })
					: fail(req, 404, 'not-found', 'No such unfinished job.')
		}),
		'/api/jobs/:id/events': route({
			GET: (req, server) => events(req as Bun.BunRequest<'/api/jobs/:id/events'>, server)
		}),
		'/api/jobs/:id/audio': route({
			GET: (req) => audio(req as Bun.BunRequest<'/api/jobs/:id/audio'>)
		})
	},
	fetch(req) {
		if (req.method === 'OPTIONS') return preflight(req);
		return fail(req, 404, 'not-found', 'Not found.');
	}
});

console.log(
	`yue2 server on http://${server.hostname}:${server.port} · models ${JSON.stringify(config.models)}` +
		` · decoders ${config.decoders.join(', ')} · queue ${config.maxQueue} · PoW ${config.powBits} bits`
);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
	process.on(sig, () => {
		runner.stop();
		void server.stop(true);
		process.exit(0);
	});
}
