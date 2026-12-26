import { afterEach, describe, expect, it, vi } from 'vitest';
import { CancelledError } from '../yue2/cancelled';
import { RemoteClient, RemoteError, remoteServer, SERVER_META, type Fetcher } from './client';
import type { JobBody, RemoteEvent, RemoteGenerateResult, RemoteResult } from './protocol';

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

/** A stand-in server: `events` answers the event stream, `audio` the sound (in turn). */
function server(opts: {
	post?: Promise<void>;
	events?: () => Response;
	audio?: (() => Response | Promise<Response>)[];
}) {
	const deleted: string[] = [];
	const posted: JobBody[] = [];
	let audioCalls = 0;
	const fetcher: Fetcher = async (input, init) => {
		const path = new URL(input).pathname;
		const method = init?.method ?? 'GET';
		if (path === '/api/challenge') return Response.json({ challenge: 'c', bits: 0 });
		if (path === '/api/jobs' && method === 'POST') {
			posted.push(JSON.parse(init!.body as string) as JobBody);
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
		if (path.endsWith('/latents')) return new Response(Float32Array.of(0.5, -0.5).buffer);
		return new Response('no', { status: 404 });
	};
	return { client: new RemoteClient('http://server.test', fetcher), deleted, posted };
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

describe('RemoteClient, the studio’s jobs', () => {
	const done = (result: RemoteResult) => () => new Response(sse([{ type: 'done', result }]));
	const selection = job.selection;
	const request = { abc: 'X:1', semanticTokens: [1, 2, 3] } as never;
	const painted: RemoteResult = {
		kind: 'render',
		result: { audioFrom: 3, audioFrames: 1, seed: 9, timings: {}, audioBytes: 8, latentBytes: 8 }
	};
	const loud = () => new Response(Float32Array.of(1.5, -2).buffer);

	it('asks for music with the job’s tokens, not the request’s', async () => {
		const music = { tokens: [7, 8], kept: 1, lmSeed: 4, truncated: true, timings: {} };
		const { client, posted } = server({ events: done({ kind: 'music', result: music }) });
		expect(await client.music({ selection, request, keep: [7] }, handlers)).toEqual(music);
		expect(posted[0]).toMatchObject({ kind: 'music', keep: [7], request: { abc: 'X:1' } });
		expect(posted[0].request).not.toHaveProperty('semanticTokens');
	});

	it('brings a render’s samples as they are', async () => {
		const { client } = server({ events: done(painted), audio: [loud] });
		const r = await client.render({ selection, request, tokens: [1] }, handlers);
		expect(r).toEqual({
			audioFrom: 3,
			audioFrames: 1,
			seed: 9,
			timings: {},
			audio: Float32Array.of(1.5, -2),
			latents: Float32Array.of(0.5, -0.5)
		});
	});

	it('downloads a sound that came incomplete again', async () => {
		const { client } = server({
			events: done(painted),
			audio: [() => new Response(new ArrayBuffer(4)), loud]
		});
		const r = await client.render({ selection, request, tokens: [1] }, handlers);
		expect([...r.audio]).toEqual([1.5, -2]);
	});

	it('takes no other kind’s result for its own', async () => {
		const { client } = server({ events: done(painted) });
		await expect(client.music({ selection, request }, handlers)).rejects.toMatchObject({
			code: 'lost'
		});
		await expect(client.run(job, handlers)).rejects.toMatchObject({ code: 'lost' });
	});
});

describe('remoteServer', () => {
	afterEach(() => vi.unstubAllGlobals());
	/** A page, from a server that makes songs or from any other. */
	const page = (marked: boolean) => {
		vi.stubGlobal('location', { origin: 'http://localhost:8787' });
		vi.stubGlobal('document', {
			querySelector: (q: string) => (marked && q === `meta[name="${SERVER_META}"]` ? {} : null)
		});
	};

	it('is the one the page came from, before the one the site was built with', () => {
		page(true);
		expect(remoteServer('', undefined)).toBe('http://localhost:8787');
		expect(remoteServer('', 'https://songs.example')).toBe('http://localhost:8787');
		// a link to another on this machine still wins
		expect(remoteServer('?remote=http://127.0.0.1:9000/', undefined)).toBe('http://127.0.0.1:9000');
	});

	it('is none on a page from anywhere else, unless the site has one', () => {
		page(false);
		expect(remoteServer('', undefined)).toBeNull();
		expect(remoteServer('', ' ')).toBeNull();
		expect(remoteServer('?remote=https://evil.example', undefined)).toBeNull();
		expect(remoteServer('', 'https://songs.example/')).toBe('https://songs.example');
	});
});
