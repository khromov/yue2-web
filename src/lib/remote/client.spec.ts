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
	/** What /api/hear says. */
	heard?: number[];
}) {
	const deleted: string[] = [];
	const sounds: { at: string; bytes: number[] }[] = [];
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
		if (method === 'POST') {
			const { search } = new URL(input);
			sounds.push({
				at: path + search,
				bytes: [...new Uint8Array(await (init!.body as Blob).arrayBuffer())]
			});
			if (path === '/api/hear') return new Response(Float32Array.from(opts.heard ?? []).buffer);
			await opts.post;
			init?.signal?.throwIfAborted();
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
		if (path.endsWith('/stems/vocals')) return new Response(Float32Array.of(0.25, 0.5).buffer);
		if (path.endsWith('/stems/other')) return new Response(Float32Array.of(-1, 1).buffer);
		return new Response('no', { status: 404 });
	};
	return { client: new RemoteClient('http://server.test', fetcher), deleted, posted, sounds };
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

	const parts: RemoteResult = { kind: 'split', result: { stems: ['vocals', 'other'], bytes: 8 } };
	const bytesOf = (...x: number[]) => [...new Uint8Array(Float32Array.from(x).buffer)];

	it('has a sound taken apart, fetches the stems, and leaves none of it there', async () => {
		const { client, sounds, deleted } = server({ events: done(parts) });
		// no more than the sound when that is part of a larger array
		const audio = Float32Array.of(9, 1, 2, 9).subarray(1, 3);
		const stems = await client.split(audio, 'bs-roformer-sw', handlers);
		expect(stems).toEqual([
			{ kind: 'vocals', audio: Float32Array.of(0.25, 0.5) },
			{ kind: 'other', audio: Float32Array.of(-1, 1) }
		]);
		expect(sounds).toEqual([
			{
				at: expect.stringMatching(
					/^\/api\/jobs\/split\?splitter=bs-roformer-sw&challenge=c&nonce=.+/
				) as string,
				bytes: bytesOf(1, 2)
			}
		]);
		expect(deleted).toEqual(['/api/jobs/j1']);
	});

	it('stops sending a sound when the visitor cancels', async () => {
		let queued!: () => void;
		const { client, sounds, deleted } = server({ post: new Promise((r) => (queued = r)) });
		const abort = new AbortController();
		const split = client.split(new Float32Array(2), 'bs-roformer-sw', handlers, abort.signal);
		await vi.waitFor(() => expect(sounds).toHaveLength(1));
		abort.abort();
		queued();
		await expect(split).rejects.toBeInstanceOf(CancelledError);
		expect(deleted).toEqual([]);
	});

	it('asks how high a sound is, and takes no answer about another one', async () => {
		const { client, sounds } = server({ heard: [220, 221, 0.5, 0.75] });
		const { hz, sure } = await client.hear(new Float32Array(600));
		expect([[...hz], [...sure]]).toEqual([
			[220, 221],
			[0.5, 0.75]
		]);
		expect(sounds[0].at).toMatch(/^\/api\/hear\?challenge=c&nonce=.+/);
		await expect(client.hear(new Float32Array(900))).rejects.toMatchObject({ code: 'lost' });
	});

	it('takes no other kind’s result for its own', async () => {
		const { client } = server({ events: done(painted) });
		await expect(client.music({ selection, request }, handlers)).rejects.toMatchObject({
			code: 'lost'
		});
		await expect(client.run(job, handlers)).rejects.toMatchObject({ code: 'lost' });
		const split = client.split(new Float32Array(2), 'bs-roformer-sw', handlers);
		await expect(split).rejects.toMatchObject({ code: 'lost' });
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
