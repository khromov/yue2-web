import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineClient } from '../../yue2/client';
import type { MusicJob, RenderJob } from '../../yue2/edit-types';
import type { PipelineEvent, Selection } from '../../yue2/pipeline';
import { defaultRequest } from '../../yue2/request';
import { createBrowserEngine } from './browser';

const selection: Selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q8_0',
	decoder: 'map-vae'
};
const request = defaultRequest();

const EVENT: PipelineEvent = { type: 'log', message: 'under way' };

/** A client that notes what it is asked, sends an event and answers with the request's name. */
function fakeClient() {
	const calls: { type: string; args: unknown[] }[] = [];
	const note =
		(type: string) =>
		async (...args: unknown[]) => {
			calls.push({ type, args: args.filter((a) => typeof a !== 'function') });
			for (const a of args) if (typeof a === 'function') (a as (e: PipelineEvent) => void)(EVENT);
			return type;
		};
	const client = {
		dead: false,
		plan: note('plan'),
		music: note('music'),
		render: note('render'),
		release: note('release')
	};
	return { client: client as unknown as EngineClient & { dead: boolean }, calls };
}

describe('createBrowserEngine', () => {
	afterEach(() => vi.unstubAllGlobals());
	const withGpu = (adapter: unknown) =>
		vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => adapter } });

	it('hands jobs to the page’s client with their events and signals', async () => {
		const { client, calls } = fakeClient();
		const engine = createBrowserEngine(() => client);
		const onEvent = vi.fn();
		const { signal } = new AbortController();
		const music: MusicJob = { selection, request };
		const render: RenderJob = { selection, request, tokens: [1] };
		await engine.plan(selection, request, { onEvent }, signal);
		await engine.music(music, { onEvent }, signal);
		await engine.render(render, { onEvent }, signal);
		expect(calls).toEqual([
			{ type: 'plan', args: [selection, request, signal] },
			{ type: 'music', args: [music, signal] },
			{ type: 'render', args: [render, signal] }
		]);
		expect(onEvent.mock.calls).toEqual([[EVENT], [EVENT], [EVENT]]);
		// a plan with no signal of its own is still not the old page's to cancel
		await engine.plan(selection, request);
		expect(calls[3].args[2]).toBeInstanceOf(AbortSignal);
	});

	it('takes a new client after a crash, and starts none only to release it', async () => {
		const first = fakeClient();
		const second = fakeClient();
		const get = vi.fn(() => (first.client.dead ? second.client : first.client));
		const engine = createBrowserEngine(get);
		await engine.release();
		expect(get).not.toHaveBeenCalled();
		await engine.music({ selection, request });
		await engine.release();
		first.client.dead = true;
		await engine.release();
		await engine.music({ selection, request });
		await engine.release();
		expect(first.calls.map((c) => c.type)).toEqual(['music', 'release']);
		expect(second.calls.map((c) => c.type)).toEqual(['music', 'release']);
	});

	it('releases what another page’s run left on the GPU', async () => {
		const { client, calls } = fakeClient();
		const get = vi.fn(() => client);
		await createBrowserEngine(get, () => client).release();
		expect(calls.map((c) => c.type)).toEqual(['release']);
		await createBrowserEngine(get, () => null).release();
		expect(calls.length).toBe(1);
		expect(get).not.toHaveBeenCalled();
	});

	it('rejects when there is no client to be had', async () => {
		const engine = createBrowserEngine(() => {
			throw new Error('no worker');
		});
		await expect(engine.music({ selection, request })).rejects.toThrow('no worker');
	});

	it('resolves a selection to what this app has', async () => {
		withGpu({ features: new Set() });
		const engine = createBrowserEngine(() => fakeClient().client);
		expect(await engine.resolve(selection)).toEqual(selection);
		// a server's file: the engine's default of the same model
		expect(
			await engine.resolve({ ...selection, weights: 'Q4', decoder: 'other' as 'map-vae' })
		).toEqual({
			...selection,
			weights: 'Q6_K',
			decoder: 'rs-x3-v2'
		});
		expect(await engine.resolve({ ...selection, model: 'other' as 'yue2-3b' })).toBeNull();
		expect(await engine.resolve({ ...selection, engine: 'blood' as 'mock' })).toBeNull();
	});

	it('needs a GPU for all but the mock engine', async () => {
		withGpu(null);
		const engine = createBrowserEngine(() => fakeClient().client);
		expect(await engine.resolve(selection)).toBeNull();
		const mock: Selection = { ...selection, engine: 'mock', weights: 'mock' };
		expect(await engine.resolve(mock)).toEqual(mock);
	});
});
