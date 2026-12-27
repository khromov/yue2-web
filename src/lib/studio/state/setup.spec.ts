import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RemoteInfo } from '../../remote/protocol';
import type { DownloadRequest } from './downloads-worker';
import { SETTINGS_KEY } from './settings';
import { Setup } from './setup.svelte';

const INFO: RemoteInfo = {
	waiting: 0,
	running: false,
	maxQueue: 5,
	gpu: null,
	models: { 'ftw-4.6b': ['Q6_K'] },
	decoders: ['rs-x3-v2'],
	mock: false,
	maxDuration: 120,
	maxSteps: 40,
	kinds: ['plan', 'generate', 'music', 'render'],
	local: true
};
const FACTS = { mock: false, server: 'http://localhost:8787', own: true, paced: null };

let info: RemoteInfo | null;
let stored: Map<string, string>;
beforeEach(() => {
	info = INFO;
	stored = new Map();
	vi.stubGlobal('fetch', () =>
		info ? Promise.resolve(Response.json(info)) : Promise.reject(new TypeError('Failed to fetch'))
	);
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => stored.get(k) ?? null,
		setItem: (k: string, v: string) => void stored.set(k, v),
		removeItem: (k: string) => void stored.delete(k)
	});
	// nothing is downloaded yet, and there is no WebGPU
	vi.stubGlobal('navigator', {
		userAgent: '',
		storage: {
			getDirectory: () =>
				Promise.resolve({
					getDirectoryHandle: () =>
						Promise.resolve({ getFileHandle: () => Promise.reject(new Error('none')) })
				})
		}
	});
});
afterEach(() => vi.unstubAllGlobals());

const settled = () => new Promise((done) => setTimeout(done, 30));
async function started(facts: Partial<typeof FACTS> = {}) {
	const setup = new Setup();
	setup.start({ ...FACTS, ...facts });
	await settled();
	return setup;
}

it('makes songs on the server that served the page, within what that takes', async () => {
	const s = await started();
	expect([s.place, s.refusal, s.longest, s.base.steps]).toEqual(['server', null, 120, 40]);
	expect(await s.suits({ ...s.selection, weights: 'Q8_0' })).toMatchObject({ weights: 'Q6_K' });
	// the model is the server's, and without WebGPU nothing can be split
	expect(s.canSplit).toBe(false);
	expect(s.downloads).toEqual({ music: 0, splitter: 0, total: 0 });
});

it('says why nothing can be made where it was chosen', async () => {
	const s = await started();
	s.set({ selection: { ...s.selection, model: 'yue2-3b' } });
	expect(s.refusal).toBe('server-no-model');
	s.set({ place: 'browser' });
	expect([s.place, s.refusal]).toEqual(['browser', 'no-webgpu']);
	await settled();
	expect(s.downloads!.music).toBeGreaterThan(3e9);
	expect(JSON.parse(stored.get(SETTINGS_KEY)!)).toEqual({
		place: 'browser',
		selection: { model: 'yue2-3b' }
	});
	s.reset();
	expect([s.changed, stored.size]).toEqual([false, 0]);
	info = null;
	const gone = await started();
	expect(gone.refusal).toBe('server-down');
	info = { ...INFO, kinds: undefined };
	await gone.askServer();
	expect(gone.refusal).toBe('server-old');
});

it('uses a server the page did not come from only when it is chosen', async () => {
	const s = await started({ own: false });
	expect([s.place, s.serverOffered]).toEqual(['browser', true]);
	s.set({ place: 'server' });
	expect(s.place).toBe('server');
});

it('is the stand-in in this browser under ?mock, unless the server has one', async () => {
	const here = await started({ mock: true });
	expect([here.place, here.refusal, here.selection.engine]).toEqual(['browser', null, 'mock']);
	info = { ...INFO, mock: true };
	const there = await started({ mock: true });
	expect([there.place, there.refusal, there.downloads?.music]).toEqual(['server', null, 0]);
});

it('counts the larger splitter file for a GPU without 16-bit floats', async () => {
	const gpu = (features: string[]) => ({
		requestAdapter: () => Promise.resolve({ features: new Set(features), info: {} })
	});
	vi.stubGlobal('navigator', { ...navigator, gpu: gpu([]) });
	expect((await started()).downloads?.splitter).toBe(700419210);
	vi.stubGlobal('navigator', { ...navigator, gpu: gpu(['shader-f16']) });
	const s = await started();
	expect([s.place, s.canSplit]).toEqual(['server', true]);
	expect(s.downloads).toEqual({ music: 0, splitter: 351215164, total: 351215164 });
});

it('counts no splitter for a browser that can’t split', async () => {
	const gpu = { requestAdapter: () => new Promise((done) => setTimeout(() => done(null), 5)) };
	vi.stubGlobal('navigator', { ...navigator, gpu });
	const s = await started();
	expect([s.place, s.canSplit, s.downloads?.total]).toEqual(['server', false, 0]);
});

it('leaves splitting and listening to a server that does them, where songs are made there', async () => {
	info = { ...INFO, splitters: ['bs-roformer-sw'], hears: true };
	stored.set(SETTINGS_KEY, JSON.stringify({ splitter: 'htdemucs' }));
	const s = await started();
	// there is no WebGPU here, and none is needed; the server has no other splitter
	expect([s.canSplit, s.splitsThere, s.splitter]).toEqual([true, true, 'bs-roformer-sw']);
	expect(s.hearsAt).toEqual({ server: FACTS.server, seconds: INFO.maxDuration });
	expect(s.serverSplitter).toBe(s.engine());
	expect(s.downloads).toEqual({ music: 0, splitter: 0, total: 0 });
	const making = { selections: [], splitter: 'bs-roformer-sw' } as const;
	// nothing to fetch, so no worker for it either
	await s.bring(making, new Set(), () => {}, new AbortController().signal);

	// one that is away can't listen, but this browser can; songs it doesn't split without being told
	info = null;
	// its answer is kept for some seconds
	vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
	await s.askServer();
	vi.restoreAllMocks();
	expect([s.place, s.hearsAt, s.splitsThere]).toEqual(['server', null, true]);

	s.set({ place: 'browser' });
	expect([s.canSplit, s.splitsThere, s.splitter]).toEqual([false, false, 'htdemucs']);
	expect([s.hearsAt, s.serverSplitter]).toEqual([null, null]);
});

it('splits and listens in this browser beside a server that does not', async () => {
	const s = await started();
	expect([s.place, s.splitsThere, s.hearsAt]).toEqual(['server', false, null]);
	info = { ...INFO, splitters: ['bs-roformer-sw'], hears: true, mock: true };
	const mock = await started({ mock: true });
	expect([mock.place, mock.splitsThere, mock.hearsAt]).toEqual(['server', false, null]);
});

it('knows whether the place can make a tag stronger: a server only if it says so', async () => {
	expect((await started()).strongTags).toBe(false);
	expect((await started({ own: false })).strongTags).toBe(true);
	info = { ...INFO, emphasis: true };
	expect((await started()).strongTags).toBe(true);
});

it('downloads what this browser needs for a job, by the GPU it turns out to have', async () => {
	const asked: DownloadRequest[] = [];
	class TestWorker {
		onmessage: ((e: { data: unknown }) => void) | null = null;
		postMessage(msg: DownloadRequest) {
			asked.push(msg);
			this.onmessage!({ data: { type: 'done' } });
		}
	}
	vi.stubGlobal('Worker', TestWorker);
	const requestAdapter = () =>
		new Promise((done) => setTimeout(() => done({ features: new Set(), info: {} }), 10));
	vi.stubGlobal('navigator', { ...navigator, gpu: { requestAdapter } });
	const paths = async (facts: Partial<typeof FACTS>) => {
		asked.length = 0;
		const s = new Setup();
		s.start({ ...FACTS, ...facts });
		await s.askServer();
		const making = { selections: [s.selection], splitter: 'bs-roformer-sw' } as const;
		await s.bring(making, new Set(), () => {}, new AbortController().signal);
		return asked.flatMap((a) => (a.type === 'download' ? a.files.map((f) => f.path) : []));
	};
	const splitter = 'bs_roformer_sw_fp32.onnx';
	expect(await paths({ own: false })).toEqual([
		'qwen.tiktoken',
		splitter,
		expect.stringMatching(/vae.*\.gguf$/i),
		expect.stringMatching(/4\.6B.*\.gguf$/)
	]);
	expect(await paths({})).toEqual([splitter]);
	expect(await paths({ mock: true })).toEqual([]);
});

it('knows from the server that another engine makes its songs, until its own does', async () => {
	const fallback = { why: 'gpu', detail: 'no matrix units', engine: 'cpp' } as const;
	info = { ...INFO, fallback };
	const s = await started();
	expect(s.fallback).toEqual(fallback);
	info = INFO;
	vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
	await s.askServer();
	expect(s.fallback).toBeNull();
	vi.restoreAllMocks();
});
