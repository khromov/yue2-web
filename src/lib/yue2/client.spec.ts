// The page's client against the real engine worker (worker.ts) on the mock engine, in one thread:
// messages are cloned and transferred between them as a browser does it.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CancelledError as Cancelled, EngineClient as Client } from './client';
import { LATENT_DIM } from './constants';
import type { MusicJob, RenderJob } from './edit-types';
import type { PipelineEvent, Selection } from './pipeline';
import { defaultRequest, type GenerateRequest } from './request';
import { setSourceOpener } from './storage';
import { loadTiktoken } from './test-utils';
import type { WorkerRequest, WorkerResponse } from './worker';

const selection: Selection = {
	engine: 'mock',
	model: 'ftw-4.6b',
	weights: 'mock',
	decoder: 'map-vae'
};
const request = (over: Partial<GenerateRequest> = {}): GenerateRequest => ({
	...defaultRequest(),
	abc: 'X:1\nM:4/4\nL:1/8\nK:C\nC8|\n',
	duration: 2,
	steps: 3,
	lmSeed: 1,
	seed: 2,
	...over
});
const music = (over: Partial<MusicJob> = {}): MusicJob => ({
	selection,
	request: request(),
	...over
});
const render = (over: Partial<RenderJob> = {}): RenderJob => ({
	selection,
	request: request(),
	tokens: Array.from({ length: 60 }, (_, i) => 6400 + (i % 12)),
	...over
});

/** Called as the worker sends a message, before the page has it. */
let onPost: (msg: WorkerResponse) => void = () => {};

/** The worker's own scope: `self` for worker.ts, whose messages go to the one FakeWorker there is. */
const scope: {
	onmessage: ((e: { data: WorkerRequest }) => void) | null;
	postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
} = {
	onmessage: null,
	postMessage: (msg, transfer) => {
		const data = structuredClone(msg, { transfer });
		FakeWorker.last?.got.push(data);
		onPost(data);
		setTimeout(() => FakeWorker.last?.onmessage?.({ data }));
	}
};
class FakeWorker {
	static last: FakeWorker | null = null;
	onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
	onerror: ((e: { message: string; preventDefault(): void }) => void) | null = null;
	/** The requests as the page sent them, cancels included. */
	sent: WorkerRequest[] = [];
	/** What the worker answered. */
	got: WorkerResponse[] = [];
	constructor() {
		FakeWorker.last = this;
	}
	postMessage(msg: WorkerRequest, transfer?: Transferable[]) {
		const data = structuredClone(msg, { transfer });
		this.sent.push(data);
		setTimeout(() => scope.onmessage?.({ data }));
	}
	terminate() {}
}

let EngineClient: typeof Client;
let CancelledError: typeof Cancelled;
beforeAll(async () => {
	const bytes = new TextEncoder().encode(await loadTiktoken());
	setSourceOpener(async (url) => ({
		url,
		size: bytes.length,
		read: async (offset, length) => bytes.subarray(offset, offset + length),
		blob: async () => null
	}));
	vi.stubGlobal('Worker', FakeWorker);
	vi.stubGlobal('self', scope);
	await import('./worker');
	({ EngineClient, CancelledError } = await import('./client'));
}, 60000);
afterEach(() => {
	vi.restoreAllMocks();
	onPost = () => {};
});
afterAll(() => {
	vi.unstubAllGlobals();
	setSourceOpener(null);
});

/** Resolves at the first event of a kind; then the job is under way. */
function when(test: (e: PipelineEvent) => boolean) {
	let onEvent: (e: PipelineEvent) => void = () => {};
	const seen = new Promise<void>((resolve) => (onEvent = (e) => void (test(e) && resolve())));
	return { onEvent, seen };
}
const writing = () => when((e) => e.type === 'progress' && e.stage === 'music' && e.done > 3);

describe('EngineClient', () => {
	it('runs the studio’s jobs, and leaves the caller its latents', async () => {
		const client = new EngineClient();
		const written = await client.music(music({ keep: [6400, 6401] }));
		expect(written).toMatchObject({ kept: 2, lmSeed: 1 });
		expect(written.tokens.length).toBe(50);

		const song = await client.render(render());
		expect([song.audioFrames, song.latents.length]).toEqual([60, 60 * LATENT_DIM]);
		// a view of the whole song's latents, as the editor has them
		const known = song.latents.subarray(10 * LATENT_DIM, 50 * LATENT_DIM);
		const part = await client.render(render({ window: { from: 20, to: 40, margin: 10, known } }));
		expect(part.latents).toEqual(song.latents.slice(20 * LATENT_DIM, 40 * LATENT_DIM));
		expect(song.latents.length).toBe(60 * LATENT_DIM);
		// only those were sent, not the song they are a view of
		const sent = FakeWorker.last!.sent.at(-1) as Extract<WorkerRequest, { type: 'render' }>;
		expect(sent.job.window!.known!.buffer.byteLength).toBe(known.byteLength);
	}, 30000);

	it('cancels the job whose signal fires, among several queued', async () => {
		const client = new EngineClient();
		const [a, b, c] = [0, 1, 2].map(() => new AbortController());
		const { onEvent, seen } = writing();
		const order: string[] = [];
		const done = (name: string) => () => void order.push(name);
		const first = client.music(music(), onEvent, a.signal);
		const second = client.music(music(), undefined, b.signal);
		const third = client.render(render(), undefined, c.signal);
		void first.then(done('first'));
		second.catch(done('second cancelled'));
		void third.then(done('third'));
		await seen;
		// waiting still: answered at once, not when its turn comes
		b.abort();
		await expect(second).rejects.toBeInstanceOf(CancelledError);
		expect((await first).tokens.length).toBe(50);
		expect((await third).audioFrames).toBe(60);
		expect(order).toEqual(['second cancelled', 'first', 'third']);
		// and it never ran: not a stage of it was heard
		const { sent, got } = FakeWorker.last!;
		expect(got.filter((m) => m.id === sent[1].id).map((m) => m.type)).toEqual(['error']);
	}, 30000);

	it('stops a running job, and runs the next as if nothing had happened', async () => {
		const client = new EngineClient();
		const stop = new AbortController();
		const { onEvent, seen } = writing();
		const progress: PipelineEvent[] = [];
		const first = client.music(
			music(),
			(e) => {
				progress.push(e);
				onEvent(e);
			},
			stop.signal
		);
		const second = client.music(music());
		await seen;
		stop.abort();
		await expect(first).rejects.toBeInstanceOf(CancelledError);
		expect(progress.some((e) => e.type === 'progress' && e.done === 50)).toBe(false);
		expect((await second).tokens.length).toBe(50);
	}, 30000);

	it('cancels a job whose result or failure is already on its way', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const client = new EngineClient();
		const jobs: [string, WorkerResponse['type'], (s: AbortSignal) => Promise<unknown>][] = [
			['music', 'result', (s) => client.music(music(), undefined, s)],
			['render', 'result', (s) => client.render(render(), undefined, s)],
			['plan', 'result', (s) => client.plan(selection, request({ abc: '' }), undefined, s)],
			['bad music', 'error', (s) => client.music(music({ keep: [-1] }), undefined, s)]
		];
		for (const [name, answer, start] of jobs) {
			const stop = new AbortController();
			onPost = (msg) => void (msg.type === answer && stop.abort());
			const end = await start(stop.signal).catch((e: unknown) => e);
			expect(stop.signal.aborted, name).toBe(true);
			expect(end, name).toBeInstanceOf(CancelledError);
			// the worker had finished: it is the page that holds to the cancel
			expect(FakeWorker.last!.got.at(-1), name).toMatchObject({ type: answer });
			expect(FakeWorker.last!.got.at(-1), name).not.toMatchObject({ aborted: true });
		}
		// the old page's cancel() is held to in the same way
		onPost = (msg) => void (msg.type === 'result' && client.cancel());
		await expect(client.generate(selection, request())).rejects.toBeInstanceOf(CancelledError);
		// and the late cancels stop nothing that comes after
		onPost = () => {};
		expect((await client.music(music())).tokens.length).toBe(50);
	}, 30000);

	it('tells a cancelled job from the one a crash took', async () => {
		const client = new EngineClient();
		const stop = new AbortController();
		const { onEvent, seen } = writing();
		const first = client.music(music(), onEvent, stop.signal);
		const second = client.music(music());
		const ends = Promise.all([first, second].map((job) => job.catch((e: unknown) => e)));
		await seen;
		stop.abort();
		FakeWorker.last!.onerror!({ message: 'out of memory', preventDefault: () => {} });
		const [a, b] = await ends;
		expect(a).toBeInstanceOf(CancelledError);
		expect(b).not.toBeInstanceOf(CancelledError);
		expect(b).toMatchObject({ message: 'out of memory' });
		expect(client.dead).toBe(true);
		// the stand-in worker outlives its crash: let it end before the next test's jobs
		const over = () => FakeWorker.last!.got.filter((m) => m.type !== 'event').length;
		await vi.waitFor(() => expect(over()).toBe(2), 20000);
	}, 30000);

	it('keeps cancel() to the old page’s run', async () => {
		const client = new EngineClient();
		const mine = new AbortController();
		const plan = client.plan(selection, request({ abc: '' }), undefined, mine.signal);
		const job = client.music(music(), undefined, mine.signal);
		client.cancel();
		// nothing of the page's runs: nobody is cancelled
		expect(FakeWorker.last!.sent.filter((m) => m.type === 'cancel')).toEqual([]);
		const song = client.generate(selection, request());
		const later = client.music(music(), undefined, mine.signal);
		client.cancel();
		await expect(song).rejects.toBeInstanceOf(CancelledError);
		expect((await plan).score).toContain('T:Mock song');
		expect((await job).tokens.length).toBe(50);
		expect((await later).tokens.length).toBe(50);
	}, 30000);

	it('sends nothing for a signal that has fired, and no cancel once a job is over', async () => {
		const client = new EngineClient();
		const stop = new AbortController();
		await client.music(music(), undefined, stop.signal);
		stop.abort();
		await expect(client.music(music(), undefined, stop.signal)).rejects.toBeInstanceOf(
			CancelledError
		);
		expect(FakeWorker.last!.sent.map((m) => m.type)).toEqual(['music']);
	}, 30000);

	it('rejects what cannot be sent and what is wrong, and goes on', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const client = new EngineClient();
		const proxied = { ...music(), keep: (() => []) as unknown as number[] };
		await expect(client.music(proxied)).rejects.toThrow(/clone/i);
		await expect(client.music(music({ keep: [-1] }))).rejects.toThrow(/tokens to keep/);
		expect(log).toHaveBeenCalledOnce();
		expect((await client.music(music())).tokens.length).toBe(50);
		await client.release();
	}, 30000);
});
