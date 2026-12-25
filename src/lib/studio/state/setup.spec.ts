import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RemoteInfo } from '../../remote/protocol';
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
	// only the splitter is this browser's
	expect(s.downloads).toEqual({ music: 0, splitter: 351215164, total: 351215164 });
	expect(await s.suits({ ...s.selection, weights: 'Q8_0' })).toMatchObject({ weights: 'Q6_K' });
	// without WebGPU nothing can be split
	expect(s.canSplit).toBe(false);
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
	expect([s.canSplit, s.downloads?.splitter]).toEqual([true, 351215164]);
});
