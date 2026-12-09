// The cloud's API (src/lib/remote/protocol.ts), answered for the site's visitors: the site hands
// their requests over through the tunnel (index.ts), as an HTTP server would get them, with who is
// asking. One GPU, one job at a time, a queue in front, one unfinished job per visitor, a proof
// of work per job.

import type {
	ApiError,
	ApiErrorCode,
	RemoteEvent,
	RemoteInfo
} from '../../src/lib/remote/protocol';
import type { Config } from './config';
import { isTerminal, type Jobs } from './jobs';
import type { Pow } from './pow';
import { parseJob } from './request';
import type { RunnerHost } from './runner-host';

const SSE_PING_MS = 15_000;
const MAX_STREAMS_PER_JOB = 4;
/** The longest body the API reads (a job: lyrics, a score and its tokens). */
const MAX_BODY = 1 << 20;

/** Answers a visitor's request. `client`: who asks, as the site counts them (null: no limit). */
export type ApiHandler = (req: Request, client: string | null) => Promise<Response>;

function json(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function fail(status: number, code: ApiErrorCode, error: string): Response {
	return json({ error, code } satisfies ApiError, status);
}

export function createApi(deps: {
	config: Config;
	jobs: Jobs;
	pow: Pow;
	runner: RunnerHost;
}): ApiHandler {
	const { config, jobs, pow, runner } = deps;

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

	async function createJob(req: Request, client: string | null): Promise<Response> {
		const text = await req.text();
		if (text.length > MAX_BODY) return fail(413, 'bad-request', 'The request is too large.');
		let body: unknown;
		try {
			body = JSON.parse(text);
		} catch {
			return fail(400, 'bad-request', 'The body is not JSON.');
		}
		const p = (body as { pow?: { challenge?: unknown; nonce?: unknown } } | null)?.pow;
		const powProblem = pow.redeem(p?.challenge, p?.nonce);
		if (powProblem) return fail(403, 'pow', powProblem);
		const spec = parseJob(body, config);
		if ('code' in spec) return fail(spec.code === 'not-offered' ? 422 : 400, spec.code, spec.error);
		const job = jobs.add(client, spec);
		if (job === 'ip-busy')
			return fail(429, 'ip-busy', 'You already have a song in the cloud: one at a time.');
		if (job === 'queue-full')
			return fail(503, 'queue-full', 'The queue is full. Try again in a few minutes.');
		if (job === 'updating')
			return fail(503, 'updating', 'The cloud is updating. Try again in a few minutes.');
		return json({ id: job.id, ahead: job.queue.ahead }, 201);
	}

	function events(req: Request, id: string): Response {
		const job = jobs.find(id);
		if (!job) return fail(404, 'not-found', 'No such job (it may have expired).');
		// a page needs one stream (two while a dropped one is noticed): more only hold sockets open
		if (job.listening >= MAX_STREAMS_PER_JOB)
			return fail(429, 'bad-request', 'Too many event streams for this job.');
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
			headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' }
		});
	}

	function audio(id: string): Response {
		const job = jobs.find(id);
		if (!job?.wavPath) return fail(404, 'not-found', 'No such song (it may have expired).');
		if (job.status !== 'done') return fail(404, 'not-found', 'The song is not ready.');
		return new Response(Bun.file(job.wavPath), {
			headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-store' }
		});
	}

	function route(req: Request, client: string | null): Response | Promise<Response> {
		const { pathname } = new URL(req.url);
		const m = req.method;
		if (pathname === '/api/info' && m === 'GET') return json(info());
		if (pathname === '/api/challenge' && m === 'GET') return json(pow.issue());
		if (pathname === '/api/jobs' && m === 'POST') return createJob(req, client);
		const job = pathname.match(/^\/api\/jobs\/([^/]+)(\/events|\/audio)?$/);
		if (job) {
			const id = decodeURIComponent(job[1]!);
			if (!job[2] && m === 'DELETE')
				return jobs.cancel(id)
					? new Response(null, { status: 204 })
					: fail(404, 'not-found', 'No such unfinished job.');
			if (job[2] === '/events' && m === 'GET') return events(req, id);
			if (job[2] === '/audio' && m === 'GET') return audio(id);
		}
		return fail(404, 'not-found', 'Not found.');
	}

	return async (req, client) => {
		try {
			return await route(req, client);
		} catch (e) {
			console.error(`${req.method} ${new URL(req.url).pathname} failed:`, e);
			return fail(500, 'bad-request', 'The cloud failed.');
		}
	};
}
