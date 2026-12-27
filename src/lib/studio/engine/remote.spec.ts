import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteError, type RemoteClient } from '../../remote/client';
import type { RemoteInfo } from '../../remote/protocol';
import { CancelledError } from '../../yue2/cancelled';
import type { MusicJob, MusicResult } from '../../yue2/edit-types';
import type { Selection } from '../../yue2/pipeline';
import { ServerEngine } from './remote';

const info: RemoteInfo = {
	waiting: 0,
	running: false,
	maxQueue: 20,
	gpu: 'Test GPU',
	models: { 'ftw-4.6b': ['Q6_K'] },
	decoders: ['rs-x3-v2'],
	mock: false,
	maxDuration: 300,
	maxSteps: 100,
	engine: 'blood',
	kinds: ['plan', 'generate', 'music', 'render'],
	local: true
};
const selection: Selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q8_0',
	decoder: 'map-vae'
};
const job = (name: string) => ({ selection, request: { style: name } }) as MusicJob;
const made = (name: string) => ({ tokens: [name.length] }) as unknown as MusicResult;

type Remote = ConstructorParameters<typeof ServerEngine>[0];

/** A stand-in client: a music job runs until the test ends it, or its signal fires. */
function setup(over: Partial<Remote> = {}) {
	const runs = new Map<string, { end: () => void; fail: (e: Error) => void }>();
	const asked: string[] = [];
	const released: number[] = [];
	const cancelled: string[] = [];
	const music: RemoteClient['music'] = (j, h, signal, onCreated) => {
		const name = j.request.style;
		asked.push(name);
		onCreated?.(`id-${name}`);
		h.onQueue(0, 0);
		h.onStart();
		return new Promise((resolve, reject) => {
			signal?.addEventListener('abort', () => reject(new CancelledError()), { once: true });
			runs.set(name, { end: () => resolve(made(name)), fail: reject });
		});
	};
	const none = () => Promise.reject(new Error('not asked for here'));
	const engine = new ServerEngine({
		info: () => Promise.resolve(info),
		run: none,
		render: none,
		split: none,
		music,
		cancel: (id) => void cancelled.push(id),
		release: async () => void released.push(asked.length),
		...over
	});
	return { engine, runs, asked, released, cancelled };
}
const tick = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('ServerEngine', () => {
	it('tells at once that another engine makes a job than the server’s own', async () => {
		const fallback = { why: 'self-test', detail: 'the attention', engine: 'cpp' } as const;
		const heard: unknown[] = [];
		const music: RemoteClient['music'] = (_job, h) => {
			h.onEvent({ type: 'fallback', fallback });
			return Promise.resolve(made('a'));
		};
		const none = () => Promise.reject(new Error('not asked for here'));
		const engine = new ServerEngine(
			{ info: none, run: none, render: none, split: none, music, cancel: () => {}, release: none },
			(f) => heard.push(f)
		);
		const events: string[] = [];
		await engine.music(job('a'), { onEvent: (e) => events.push(e.type) });
		expect(heard).toEqual([fallback]);
		expect(events).toEqual(['fallback']);
	});

	it('runs jobs one at a time in the order asked, and tells each its place', async () => {
		const { engine, runs, asked } = setup();
		const places: Record<string, (number | null)[]> = { a: [], bb: [], ccc: [] };
		const jobs = Object.keys(places).map((n) =>
			engine.music(job(n), { onQueue: (p) => places[n].push(p) })
		);
		await tick();
		expect(asked).toEqual(['a']);
		runs.get('a')!.end();
		await tick();
		expect(asked).toEqual(['a', 'bb']);
		runs.get('bb')!.end();
		await tick();
		runs.get('ccc')!.end();
		expect(await Promise.all(jobs)).toEqual([made('a'), made('bb'), made('ccc')]);
		// the server's own queue (0 ahead), then running
		expect(places).toEqual({ a: [0, null], bb: [1, 0, null], ccc: [2, 1, 0, null] });
	});

	it('a job cancelled while it waits is never sent, and those behind move up', async () => {
		const { engine, runs, asked } = setup();
		const first = engine.music(job('a'));
		const abort = new AbortController();
		const second = engine.music(job('bb'), {}, abort.signal);
		const places: (number | null)[] = [];
		const third = engine.music(job('ccc'), { onQueue: (p) => places.push(p) });
		abort.abort();
		await expect(second).rejects.toBeInstanceOf(CancelledError);
		expect(places).toEqual([2, 1]);
		await tick();
		runs.get('a')!.end();
		await first;
		await tick();
		runs.get('ccc')!.end();
		await third;
		expect(asked).toEqual(['a', 'ccc']);
	});

	it('takes a sound apart in its turn, and tells how far it is', async () => {
		const asked: string[] = [];
		const stems = [{ kind: 'vocals' as const, audio: Float32Array.of(1, 2) }];
		const split: RemoteClient['split'] = (audio, splitter, h) => {
			asked.push(`${splitter} ${audio.length}`);
			h.onStart();
			h.onEvent({ type: 'split', stage: 'download', done: 5, total: 10 });
			h.onEvent({ type: 'log', message: 'on the processor' });
			h.onEvent({ type: 'split', stage: 'split', done: 1, total: 2 });
			return Promise.resolve(stems);
		};
		const { engine, runs } = setup({ split });
		const before = engine.music(job('a'));
		const seen: unknown[] = [];
		const work = engine.split({
			audio: new Float32Array(4),
			model: 'bs-roformer-sw',
			onProgress: (p) => seen.push(p)
		});
		await tick();
		expect(asked).toEqual([]);
		runs.get('a')!.end();
		await before;
		expect(await work).toEqual({ stems });
		expect(asked).toEqual(['bs-roformer-sw 4']);
		expect(seen).toEqual([
			{ stage: 'download', done: 5, total: 10 },
			{ stage: 'split', done: 1, total: 2 }
		]);
	});

	it('goes on after a failure and after a cancel', async () => {
		const { engine, runs, asked } = setup();
		const abort = new AbortController();
		const failing = engine.music(job('a'));
		const cancelled = engine.music(job('bb'), {}, abort.signal);
		const last = engine.music(job('ccc'));
		await tick();
		runs.get('a')!.fail(new Error('the GPU process stopped'));
		await expect(failing).rejects.toThrow('stopped');
		await tick();
		abort.abort();
		await expect(cancelled).rejects.toBeInstanceOf(CancelledError);
		await tick();
		runs.get('ccc')!.end();
		expect(await last).toEqual(made('ccc'));
		expect(asked).toEqual(['a', 'bb', 'ccc']);
		// a signal that fired before the call asks nothing of the server
		await expect(engine.music(job('d'), {}, abort.signal)).rejects.toBeInstanceOf(CancelledError);
		expect(asked).toHaveLength(3);
	});

	it('waits while the server still holds the visitor’s last job, but not for ever', async () => {
		let refusals = 2;
		const busy = () => new RemoteError('one at a time', 'ip-busy');
		const music = vi.fn(() =>
			refusals-- > 0 ? Promise.reject(busy()) : Promise.resolve(made('a'))
		);
		const { engine } = setup({ music });
		const run = engine.music(job('a'));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(await run).toEqual(made('a'));
		expect(music).toHaveBeenCalledTimes(3);
		refusals = Infinity;
		const never = expect(engine.music(job('a'))).rejects.toMatchObject({ code: 'ip-busy' });
		await vi.advanceTimersByTimeAsync(60_000);
		await never;
	});

	it('runs a selection with the server’s files, and says when it can’t', async () => {
		const { engine } = setup();
		expect(await engine.resolve(selection)).toEqual({
			...selection,
			weights: 'Q6_K',
			decoder: 'rs-x3-v2'
		});
		expect(await engine.resolve({ ...selection, model: 'yue2-3b' })).toBeNull();
		// a server from before the studio makes songs only
		const old: RemoteInfo = { ...info, kinds: undefined };
		expect(await setup({ info: async () => old }).engine.resolve(selection)).toBeNull();
	});

	it('asks what the server is again after a failure, and now and then', async () => {
		let up = false;
		const ask = vi.fn(() => (up ? Promise.resolve(info) : Promise.reject(new Error('down'))));
		const { engine } = setup({ info: ask });
		await expect(engine.resolve(selection)).rejects.toThrow('down');
		up = true;
		await engine.resolve(selection);
		await engine.resolve(selection);
		expect(ask).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(11_000);
		await engine.resolve(selection);
		expect(ask).toHaveBeenCalledTimes(3);
	});

	it('gives back only this machine’s memory, after the jobs before it', async () => {
		const { engine, runs, released } = setup();
		const first = engine.music(job('a'));
		const release = engine.release();
		await tick();
		expect(released).toEqual([]);
		runs.get('a')!.end();
		await first;
		await release;
		expect(released).toEqual([1]);
		const away = setup({ info: async () => ({ ...info, local: false }) });
		await away.engine.release();
		expect(away.released).toEqual([]);
		// a server that is gone has none to give
		await setup({ info: () => Promise.reject(new Error('down')) }).engine.release();
	});

	it('stops its job on the server when the page closes', async () => {
		const { engine, runs, cancelled } = setup();
		engine.leave();
		const run = engine.music(job('a'));
		await tick();
		engine.leave();
		runs.get('a')!.end();
		await run;
		engine.leave();
		expect(cancelled).toEqual(['id-a']);
	});
});
