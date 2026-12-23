import { describe, expect, it } from 'vitest';
import { CancelledError } from '../yue2/cancelled';
import { RemoteClient, RemoteError, type Fetcher } from './client';
import type { RemoteEvent, RemoteGenerateResult } from './protocol';

const song: RemoteGenerateResult = {
	score: 'X:1',
	abcIds: [],
	tokens: [1, 2],
	frames: 2,
	lmSeed: 1,
	seed: 2,
	truncated: false,
	timings: {},
	wavBytes: 4
};
const sse = (events: RemoteEvent[]) =>
	events.map((e, i) => `id: ${i + 1}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const handlers = { onQueue: () => {}, onStart: () => {}, onEvent: () => {} };
const job = {
	kind: 'generate' as const,
	selection: {
		engine: 'mock' as const,
		model: 'ftw-4.6b' as const,
		weights: 'mock',
		decoder: 'map-vae' as const
	},
	request: {} as never
};

/** A stand-in server: `events` answers the event stream, `audio` the WAV (in turn). */
function server(opts: {
	post?: Promise<void>;
	events?: () => Response;
	audio?: (() => Response | Promise<Response>)[];
}) {
	const deleted: string[] = [];
	let audioCalls = 0;
	const fetcher: Fetcher = async (input, init) => {
		const path = new URL(input).pathname;
		const method = init?.method ?? 'GET';
		if (path === '/api/challenge') return Response.json({ challenge: 'c', bits: 0 });
		if (path === '/api/jobs' && method === 'POST') {
			await opts.post;
			return Response.json({ id: 'j1', ahead: 0 }, { status: 201 });
		}
		if (method === 'DELETE') {
			deleted.push(path);
			return new Response(null, { status: 204 });
		}
		if (path.endsWith('/events'))
			return (
				opts.events?.() ??
				new Response(sse([{ type: 'done', result: { kind: 'generate', result: song } }]))
			);
		if (path.endsWith('/audio')) {
			const answer = opts.audio?.[audioCalls++];
			if (!answer) return new Response(new Uint8Array([1, 2, 3, 4]));
			return answer();
		}
		return new Response('no', { status: 404 });
	};
	return { client: new RemoteClient('http://server.test', fetcher), deleted };
}

describe('RemoteClient', () => {
	it('stops the job on the server when the visitor cancels while it is being queued', async () => {
		let queued!: () => void;
		const { client, deleted } = server({ post: new Promise((r) => (queued = r)) });
		const abort = new AbortController();
		const run = client.run(job, handlers, abort.signal);
		await new Promise((r) => setTimeout(r, 10));
		abort.abort(); // the request is under way: the server may have made the job
		queued();
		await expect(run).rejects.toBeInstanceOf(CancelledError);
		expect(deleted).toEqual(['/api/jobs/j1']);
	});

	it('stops the job on the server when the page gives up following it', async () => {
		const { client, deleted } = server({ events: () => new Response('gone', { status: 404 }) });
		await expect(client.run(job, handlers)).rejects.toMatchObject({ code: 'lost' });
		expect(deleted).toEqual(['/api/jobs/j1']);
	});

	it('downloads a finished song again after a network failure', async () => {
		const { client } = server({
			audio: [
				() => {
					throw new TypeError('network');
				}
			]
		});
		const { wav } = await client.run(job, handlers);
		expect(wav?.size).toBe(4);
	});

	it('does not ask again for a song the server no longer has', async () => {
		const { client } = server({
			audio: [() => Response.json({ error: 'gone', code: 'not-found' }, { status: 404 })]
		});
		const e = await client.run(job, handlers).catch((err: unknown) => err);
		expect(e).toBeInstanceOf(RemoteError);
		expect(e).toMatchObject({ code: 'not-found' });
	});
});
