// The server's handle on the Blood engine, against a stand-in process (fixtures/stub-blood.ts):
// every kind of job from its order to its result, and a process that fails in every way.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NATIVE_SPLITTERS, NATIVE_STEMS } from '../../src/lib/studio/separation/native';
import { GGUF, TOKENIZER, setModelBaseOverride } from '../../src/lib/yue2/models';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import { defaultRequest } from '../../src/lib/yue2/request';
import { BloodHost } from '../src/blood-host';
import { RunError } from '../src/engine-host';
import { useModelsDir } from '../src/models';
import type { JobSpec } from '../src/request';
import type { Config } from '../src/config';
import { bloodSetup } from './fixtures/blood-setup';

const selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v2'
} as const;
const request = (over: Partial<ReturnType<typeof defaultRequest>> = {}) => ({
	...defaultRequest(),
	abc: 'X:1\nK:C\nC|',
	seed: 7,
	lmSeed: 8,
	...over
});
const noop = () => {};

let dir: string;
let host: BloodHost;
let paths: { bloodApp: string; modelsDir: string };

function start(limits?: { silentMs?: number; idleMs?: number }, app = paths.bloodApp) {
	host = new BloodHost({ ...paths, bloodApp: app, modelsBase: null }, limits);
	host.start();
	return host;
}
/** What a test looks at behind the host's doors. */
const inside = (h: BloodHost) =>
	h as unknown as {
		proc: { pid: number; kill(signal: string): void };
		job: { answered: boolean } | null;
		collect: (...args: unknown[]) => Promise<unknown>;
	};
const pid = () => inside(host).proc.pid;
const alive = (id: number) => {
	try {
		return process.kill(id, 0);
	} catch {
		return false;
	}
};
/** Run a job that the engine never ends by itself; resolves once it is at it. */
async function hang(h: BloodHost, id: string) {
	const spec: JobSpec = { kind: 'music', selection, request: request({ style: 'hang' }) };
	let begun!: () => void;
	const running = new Promise<void>((r) => (begun = r));
	const ended = h.run(id, spec, join(dir, id), () => begun()).catch((e: unknown) => e);
	await running;
	return { ended };
}
/** The orders the engine has read. */
const orders = async () =>
	(await Bun.file(join(dir, 'orders')).text())
		.trim()
		.split('\n')
		.map((l) => JSON.parse(l) as string | Record<string, { job: Record<string, unknown> }>);

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'yue2-blood-'));
	paths = await bloodSetup(dir);
	// another test file may have left a mirror set: these run in one process
	setModelBaseOverride(null);
	useModelsDir({ modelsDir: paths.modelsDir, modelsBase: null } as Config);
});
afterEach(async () => {
	host?.stop();
	// Windows lets go of a program's file a moment after its end
	await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

describe('BloodHost', () => {
	test('writes music after the kept tokens', async () => {
		const events: PipelineEvent[] = [];
		const spec: JobSpec = {
			kind: 'music',
			selection,
			request: request({ lmSeed: -1 }),
			keep: [5, 6],
			abcIds: [55, 25],
			guidance: [{ from: 0, cfgScale: 2, cfgLyrics: null }]
		};
		const r = await start().run('a', spec, join(dir, 'a'), (e) => events.push(e));
		if (r.kind !== 'music') throw new Error(r.kind);
		expect(r.result).toMatchObject({ tokens: [5, 6, 101, 102, 103], kept: 2, truncated: false });
		expect(r.result.timings.music?.units).toBe(3);
		const [order] = await orders();
		const { job } = (order as { Music: { job: Record<string, unknown> } }).Music;
		expect(job).toMatchObject({
			model: join(paths.modelsDir, GGUF['ftw-4.6b'].Q6_K.repo, GGUF['ftw-4.6b'].Q6_K.path),
			fast: true,
			keep: [5, 6],
			abc_ids: [55, 25],
			guidance: [{ from: 0, cfg_scale: 2, cfg_lyrics: 2 }],
			folder: join(dir, 'a')
		});
		// a random seed is drawn on this side, told to the engine and to the page
		expect(r.result.lmSeed).toBeGreaterThanOrEqual(0);
		expect(JSON.parse(job.request as string)).toMatchObject({ lm_seed: r.result.lmSeed });
		expect(events.filter((e) => e.type === 'stage').map((e) => e.stage)).toEqual([
			'engine',
			'load-ar',
			'music'
		]);
	});

	test('has an emphasis in an order of its own, and an older engine’s refusal in plain words', async () => {
		const h = start();
		const tag = { kind: 'tag' as const, text: 'cello', weight: 2 };
		const music = (style: string, emphasis: (typeof tag)[]): JobSpec => ({
			kind: 'music',
			selection,
			request: request({ style }),
			keep: [5],
			emphasis
		});
		const run = (id: string, spec: JobSpec) => h.run(id, spec, join(dir, id), noop);
		const r = await run('a', music('folk, cello', [tag]));
		expect(r.kind === 'music' && r.result.tokens).toEqual([5, 101, 102, 103]);
		const [order] = await orders();
		expect(order).toMatchObject({
			Emphasised: { job: { keep: [5] }, emphasis: [{ style: 'folk', weight: 2 }] }
		});

		const why = (e: unknown) => (e as RunError).message;
		expect(await run('b', music('old, cello', [tag])).catch(why)).toMatch(/older than the server/);
		// without one it does what it could do before
		expect((await run('c', music('old, cello', [{ ...tag, weight: 0 }]))).kind).toBe('music');
		// what went wrong once it had begun is told as it is
		const fails = await run('d', music('refuse', [{ ...tag, text: 'refuse' }])).catch(why);
		expect(fails).toBe('cannot read [a server path]');
	});

	test('paints a window: its sound as made, in whole frames, held to the known latents', async () => {
		const known = new Float32Array(40 * 64);
		known.fill(0.25, 0, 64).fill(-0.5, 39 * 64);
		const tokens = Array.from({ length: 200 }, (_, i) => i);
		const window = { from: 100, to: 120, margin: 10, known };
		const spec: JobSpec = { kind: 'render', selection, request: request(), tokens, window };
		const r = await start().run('a', spec, join(dir, 'a'), noop);
		if (r.kind !== 'render') throw new Error(r.kind);
		expect(r.result).toMatchObject({ audioFrom: 90, audioFrames: 40, seed: 7 });
		const read = async (name: string) =>
			new Float32Array(await Bun.file(join(dir, 'a', name)).arrayBuffer());
		const audio = await read('audio.f32');
		// both channels whole: the engine leaves out the last 64 samples of each
		expect(audio.length).toBe(2 * 40 * 1920);
		expect(audio.byteLength).toBe(r.result.audioBytes);
		const n = audio.length / 2;
		// past full scale and from the first sample on: neither normalised nor faded in
		expect([
			audio[0],
			audio[n - 65],
			audio[n - 64],
			audio[n],
			audio[2 * n - 65],
			audio.at(-1)
		]).toEqual([1.75, 1.75, 0, -1.5, -1.5, 0]);
		const latents = await read('latents.f32');
		expect([latents.length, latents[0], latents.at(-1)]).toEqual([20 * 64, 0.25, -0.5]);
	});

	test('plans a score, with the ids the model wrote', async () => {
		const events: PipelineEvent[] = [];
		const spec: JobSpec = { kind: 'plan', selection, request: request({ abc: 'X:1' }) };
		const r = await start().run('a', spec, join(dir, 'a'), (e) => events.push(e));
		if (r.kind !== 'plan') throw new Error(r.kind);
		// the engine plans only what has no score yet
		const [order] = (await orders()) as { Make: { job: { request: string; plan: boolean } } }[];
		expect(order!.Make.job.plan).toBe(true);
		expect(JSON.parse(order!.Make.job.request)).toMatchObject({ abc: '' });
		expect(r.plan).toMatchObject({ score: 'X:1\nM:4/4\nK:C\nCDEF|', lmSeed: 8, attempts: 2 });
		// a token a character, which the text would not give again
		expect(r.plan.abcIds).toEqual(
			[...r.plan.score].map((c) => (c === '\n' ? 198 : c.charCodeAt(0) - 33))
		);
		expect(events.findLast((e) => e.type === 'score')).toMatchObject({ text: r.plan.score });
	});

	test('has an older engine’s score read again for its ids', async () => {
		const h = start();
		const old = request({ style: 'old', abc: '' });
		const r = await h.run('a', { kind: 'plan', selection, request: old }, join(dir, 'a'), noop);
		if (r.kind !== 'plan') throw new Error(r.kind);
		const { abcIds, score } = r.plan;
		expect(abcIds.length).toBeGreaterThan(5);
		expect(abcIds.length).toBeLessThan(score.length);
		// the ids it was given it left alone
		const spec: JobSpec = { kind: 'generate', selection, request: old, abcIds: [55, 25] };
		const song = await h.run('b', spec, join(dir, 'b'), noop);
		expect(song).toMatchObject({ result: { score, abcIds } });
	});

	test('makes a song of a score’s exact ids, and gives them back with it', async () => {
		const abc = 'X:1\nK:C\nC|';
		const spec: JobSpec = {
			kind: 'generate',
			selection,
			request: request({ abc }),
			abcIds: [55, 25]
		};
		const r = await start().run('a', spec, join(dir, 'a'), noop);
		expect((await orders())[0]).toMatchObject({ Make: { job: { abc_ids: [55, 25] } } });
		expect(r).toMatchObject({ result: { abcIds: [55, 25] } });
	});

	test('finishes a whole song as the page does', async () => {
		const spec: JobSpec = { kind: 'generate', selection, request: request({ abc: '' }) };
		const r = await start().run('a', spec, join(dir, 'a'), noop);
		if (r.kind !== 'generate') throw new Error(r.kind);
		expect(r.result).toMatchObject({ tokens: [5, 6], frames: 2, seed: 7, truncated: true });
		const wav = new DataView(await Bun.file(join(dir, 'a/song.wav')).arrayBuffer());
		expect(wav.byteLength).toBe(r.result.wavBytes);
		// 24-bit, and the first sample faded to nothing
		expect([wav.getUint16(20, true), wav.getUint16(34, true)]).toEqual([1, 24]);
		expect(wav.getUint32(44 + 3, true) & 0xffffff).toBe(0);
	});

	test('says that another engine does the work, to the job and to who asks later', async () => {
		const h = start();
		const events: PipelineEvent[] = [];
		const plan = (style: string): JobSpec => ({
			kind: 'plan',
			selection,
			request: request({ style })
		});
		expect(h.fallback).toBeNull();
		await h.run('a', plan('unfit'), join(dir, 'a'), (e) => events.push(e));
		const fallback = {
			why: 'self-test',
			detail: 'the attention: ours round differently',
			engine: 'cpp'
		} as const;
		expect(events.filter((e) => e.type === 'fallback')).toEqual([{ type: 'fallback', fallback }]);
		expect(h.fallback).toEqual(fallback);
		// where it isn't stays on this machine
		events.length = 0;
		await h.run('b', plan('unfit alone'), join(dir, 'b'), (e) => events.push(e));
		expect(h.fallback).toEqual({ ...fallback, engine: 'own' });
		expect(JSON.stringify(events)).not.toContain('secret');
	});

	test('forgets about another engine when a model opens on its own, not before', async () => {
		const h = start();
		const run = (id: string, style: string, decoder: 'rs-x3-v2' | 'map-vae' = 'rs-x3-v2') =>
			h.run(
				id,
				{ kind: 'plan', selection: { ...selection, decoder }, request: request({ style }) },
				join(dir, id),
				(e) => e.type === 'fallback' && told.push(id)
			);
		const told: string[] = [];
		await run('a', 'unfit');
		// the same files stay open: the engine doesn't say it again, but this may be another visitor's
		await run('b', '');
		expect(told).toEqual(['a', 'b']);
		expect(h.fallback).toMatchObject({ engine: 'cpp' });
		await run('c', '', 'map-vae');
		expect(h.fallback).toBeNull();
		expect(told).toEqual(['a', 'b']);
		await run('d', 'unfit');
		// a fresh process has not opened anything yet: what is known stays until it has
		await h.release();
		expect(h.fallback).toMatchObject({ engine: 'cpp' });
		await run('e', '');
		expect(h.fallback).toBeNull();
	});

	test('a refusal reaches the page without the server’s paths, and the next job runs', async () => {
		const h = start();
		const bad: JobSpec = { kind: 'plan', selection, request: request({ style: 'refuse' }) };
		const e = await h.run('a', bad, join(dir, 'a'), noop).catch((err: unknown) => err as RunError);
		expect(e).toBeInstanceOf(RunError);
		expect((e as RunError).message).toBe('cannot read [a server path]');
		const good: JobSpec = { kind: 'plan', selection, request: request() };
		expect((await h.run('b', good, join(dir, 'b'), noop)).kind).toBe('plan');
	});

	test('cancels a job; the process stays for the next', async () => {
		const h = start();
		const { ended } = await hang(h, 'a');
		h.cancel('a');
		expect(await ended).toMatchObject({ aborted: true });
		expect((await orders()).at(-1)).toBe('Cancel');
		expect(h.up).toBe(true);
	});

	test.each(['cancel', 'kill'] as const)(
		'a job stopped (%s) while its files are read leaves the next one alone',
		async (how) => {
			const h = start();
			const spec = (style = ''): JobSpec => ({
				kind: 'music',
				selection,
				request: request({ style })
			});
			// the reading of the first job's files ends when this test says so
			let read!: () => void;
			const gate = new Promise<void>((r) => (read = r));
			const { collect } = inside(h);
			const reading: Promise<unknown>[] = [];
			inside(h).collect = (...args) => {
				const done = (reading.length ? Promise.resolve() : gate).then(() => collect.apply(h, args));
				reading.push(done);
				return done;
			};
			const first = h.run('a', spec(), join(dir, 'a'), noop).catch((e: unknown) => e);
			while (!inside(h).job?.answered) await Bun.sleep(1);
			h[how]('a', 'too long');
			expect(await first).toMatchObject({ aborted: how === 'cancel' });
			const events: PipelineEvent[] = [];
			const next = h.run('b', spec('slow'), join(dir, 'b'), (e) => events.push(e));
			while (!events.length) await Bun.sleep(1);
			read();
			await reading[0];
			const r = await next;
			expect(r.kind === 'music' && r.result.tokens).toEqual([101, 102, 103]);
			expect(events.at(-1)).toMatchObject({ type: 'progress', stage: 'music' });
		}
	);

	test('a crash fails the job it took along, and the next waits for the new process', async () => {
		const h = start();
		const bad: JobSpec = { kind: 'plan', selection, request: request({ style: 'crash' }) };
		const e = await h.run('a', bad, join(dir, 'a'), noop).catch((err: unknown) => err as Error);
		expect((e as Error).message).toMatch(/Blood engine stopped unexpectedly \(exit code 3\)/);
		const good: JobSpec = { kind: 'plan', selection, request: request() };
		expect((await h.run('b', good, join(dir, 'b'), noop)).kind).toBe('plan');
	}, 15_000);

	test('an engine that died with nothing to do takes no job and no server along', async () => {
		const h = start();
		const spec: JobSpec = {
			kind: 'music',
			selection,
			request: request(),
			// a long song's: more than a pipe holds at once
			keep: Array.from({ length: 11_000 }, (_, i) => 20_000 + i)
		};
		await h.run('a', spec, join(dir, 'a'), noop);
		inside(h).proc.kill('SIGKILL');
		const ended = await h.run('b', spec, join(dir, 'b'), noop).catch((e: unknown) => e);
		// it was sent before the end was known, or it waited for the next process
		if (ended instanceof Error) expect(ended.message).toContain('stopped unexpectedly');
		const r = await h.run('c', spec, join(dir, 'c'), noop);
		expect(r.kind === 'music' && r.result.tokens).toHaveLength(11_003);
	}, 15_000);

	test('an engine that doesn’t know the order is not waited for', async () => {
		const h = start({ silentMs: 300 });
		const spec: JobSpec = { kind: 'plan', selection, request: request({ style: 'deaf' }) };
		const e = await h.run('a', spec, join(dir, 'a'), noop).catch((err: unknown) => err as Error);
		expect((e as Error).message).toContain('older than this server');
	});

	test('gives its memory back when asked and when idle, and works again after', async () => {
		const h = start({ idleMs: 100 });
		const spec: JobSpec = { kind: 'plan', selection, request: request() };
		await h.run('a', spec, join(dir, 'a'), noop);
		const first = pid();
		await Bun.sleep(600);
		const second = pid();
		expect(second).not.toBe(first);
		// nothing was made since: it stays, there is nothing to give back
		await Bun.sleep(300);
		await h.release();
		expect(pid()).toBe(second);
		await h.run('b', spec, join(dir, 'b'), noop);
		await h.release();
		expect(alive(second)).toBe(false);
		expect((await h.run('c', spec, join(dir, 'c'), noop)).kind).toBe('plan');
	});

	test('gives its memory back when idle after a job that never got to it, too', async () => {
		const h = start({ idleMs: 100 });
		const spec: JobSpec = { kind: 'music', selection, request: request() };
		await h.run('a', spec, join(dir, 'a'), noop);
		const first = pid();
		// stopped while its files are looked for
		const next = h.run('b', spec, join(dir, 'b'), noop).catch((e: unknown) => e);
		h.cancel('b');
		expect(await next).toMatchObject({ aborted: true });
		await Bun.sleep(600);
		expect(alive(first)).toBe(false);
	});

	test('asked for its memory while a job has it, gives it back at the job’s end', async () => {
		const h = start();
		const { ended } = await hang(h, 'a');
		const first = pid();
		let free = false;
		const freed = h.release().then(() => (free = true));
		await Bun.sleep(50);
		// the job isn't stopped for it
		expect([free, alive(first)]).toEqual([false, true]);
		h.cancel('a');
		expect(await ended).toMatchObject({ aborted: true });
		await freed;
		expect(alive(first)).toBe(false);
	});

	test('a score’s tokenizer that can’t be had fails the job before the engine works', async () => {
		await rm(join(paths.modelsDir, TOKENIZER.repo, TOKENIZER.path), { force: true });
		const mirror = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 404 }) });
		try {
			const modelsBase = `http://127.0.0.1:${mirror.port}`;
			useModelsDir({ modelsDir: paths.modelsDir, modelsBase } as Config);
			host = new BloodHost({ ...paths, modelsBase });
			host.start();
			const spec = (kind: 'plan' | 'generate' | 'music'): JobSpec => ({
				kind,
				selection,
				request: request({ abc: kind === 'music' ? 'X:1' : '' })
			});
			for (const kind of ['plan', 'generate'] as const) {
				const e = await host.run(kind, spec(kind), join(dir, kind), noop).catch((err) => err);
				expect(e).toBeInstanceOf(RunError);
				expect((e as Error).message).toContain('404');
			}
			expect(await Bun.file(join(dir, 'orders')).exists()).toBe(false);
			// nor is it asked for where no score is written
			expect((await host.run('m', spec('music'), join(dir, 'm'), noop)).kind).toBe('music');
		} finally {
			void mirror.stop(true);
		}
	});

	describe('with sounds', () => {
		/** A split of a sound that begins with `first`, in a folder of its own as the server makes it. */
		async function sound(id: string, first = 0.5): Promise<JobSpec> {
			const audio = join(dir, id, 'mix.f32');
			await mkdir(join(dir, id));
			await Bun.write(audio, Float32Array.of(first, 0.25, -0.5, -1.5));
			return { kind: 'split', splitter: 'bs-roformer-sw', audio };
		}
		const model = NATIVE_SPLITTERS['bs-roformer-sw']!;

		test('knows from the program what it can do, an older or incomplete one too', async () => {
			expect(start().tools).toEqual({ splitters: ['bs-roformer-sw'], hears: true });
			const says = (text: string) => Bun.write(join(dir, 'tools.json'), text);
			for (const text of [
				'',
				'Usage: yue2',
				'{"split":false,"hear":false,"missing":"no library"}'
			]) {
				await says(text);
				expect(new BloodHost({ ...paths, modelsBase: null }).tools).toEqual({
					splitters: [],
					hears: false
				});
			}
			await says('{"split":false,"hear":true,"missing":null}');
			const h = new BloodHost({ ...paths, modelsBase: null });
			expect(h.tools).toEqual({ splitters: [], hears: true });
			// a program that isn't there can do nothing either
			const none = new BloodHost({ ...paths, bloodApp: join(dir, 'nowhere'), modelsBase: null });
			expect(none.tools.hears).toBe(false);
		});

		test('takes a song apart, and keeps no copy of it', async () => {
			const events: PipelineEvent[] = [];
			const spec = await sound('a');
			const r = await start().run('a', spec, join(dir, 'a'), (e) => events.push(e));
			expect(r).toEqual({ kind: 'split', result: { stems: [...NATIVE_STEMS], bytes: 16 } });
			const [order] = await orders();
			expect(order).toEqual({
				Split: {
					job: {
						model: join(paths.modelsDir, model.repo, model.path),
						audio: join(dir, 'a', 'mix.f32'),
						folder: join(dir, 'a')
					}
				}
			});
			expect(events.filter((e) => e.type === 'split')).toEqual([
				{ type: 'split', stage: 'load', done: 0, total: 1 },
				{ type: 'split', stage: 'split', done: 0, total: 2 },
				{ type: 'split', stage: 'split', done: 2, total: 2 }
			]);
			const files = await readdir(join(dir, 'a'));
			expect(files.sort()).toEqual(NATIVE_STEMS.map((s) => `${s}.f32`).sort());
		});

		test('stops a split, fails one with its reason, and makes a song next', async () => {
			const h = start();
			let begun!: () => void;
			const running = new Promise<void>((r) => (begun = r));
			const hung = h
				.run('a', await sound('a', 2), join(dir, 'a'), (e) => {
					if (e.type === 'split' && e.stage === 'split') begun();
				})
				.catch((e: unknown) => e);
			await running;
			h.cancel('a');
			expect(await hung).toMatchObject({ aborted: true });
			const why = (e: unknown) => (e as Error).message;
			const run = async (id: string, first: number) =>
				h.run(id, await sound(id, first), join(dir, id), noop).catch(why);
			expect(await run('b', 3)).toBe('cannot read [a server path]');
			expect(await run('c', 4)).toContain('not as long as the song');
			const song: JobSpec = { kind: 'plan', selection, request: request() };
			expect((await h.run('d', song, join(dir, 'd'), noop)).kind).toBe('plan');
		});

		test('says again which engine makes the songs once one follows a split', async () => {
			const h = start();
			const plan = (style: string): JobSpec => ({
				kind: 'plan',
				selection,
				request: request({ style })
			});
			await h.run('a', plan('unfit'), join(dir, 'a'), noop);
			const events: PipelineEvent[] = [];
			const note = (e: PipelineEvent) => void events.push(e);
			await h.run('b', await sound('b'), join(dir, 'b'), note);
			// a split has nothing to do with it, and changes nothing about it
			expect(events.some((e) => e.type === 'fallback')).toBe(false);
			expect(h.fallback).toMatchObject({ engine: 'cpp' });
			await h.run('c', plan(''), join(dir, 'c'), note);
			expect(h.fallback).toBeNull();
		});

		test('listens while a song is made, to as many as come', async () => {
			const h = start();
			const { ended } = await hang(h, 'a');
			const from = join(dir, 'mono.f32');
			await Bun.write(from, new Float32Array(1024).fill(0.5));
			const signal = new AbortController().signal;
			const heard = await Promise.all(
				Array.from({ length: 5 }, async (_, i) => {
					const to = join(dir, `heard-${i}.f32`);
					await h.hear(from, to, signal);
					return [...new Float32Array(await Bun.file(to).arrayBuffer())];
				})
			);
			for (const one of heard) expect(one).toEqual([440, 440, 440, 440, 0.75, 0.75, 0.75, 0.75]);
			// those that fail, or that nobody waits for any more, hold up nobody
			await Bun.write(from, Float32Array.of(3));
			const to = join(dir, 'none.f32');
			const failed = await Promise.allSettled([
				...[1, 2, 3].map(() => h.hear(from, to, signal)),
				h.hear(from, to, AbortSignal.abort())
			]);
			const whys = failed.map((f) => (f.status === 'rejected' ? (f.reason as Error).message : ''));
			expect(whys.slice(0, 3)).toEqual(Array(3).fill('cannot hear [a server path]'));
			expect(whys[3]).toContain('aborted');
			await Bun.write(from, Float32Array.of(0.5));
			await h.hear(from, to, signal);
			expect(Bun.file(to).size).toBe(8);
			h.cancel('a');
			expect(await ended).toMatchObject({ aborted: true });
		});

		test('who gives up while waiting to be heard goes at once, and at its end all do', async () => {
			const h = start();
			const from = join(dir, 'mono.f32');
			// the stand-in never ends with these
			await Bun.write(from, Float32Array.of(2));
			const all = new AbortController();
			const hear = (signal: AbortSignal) =>
				h.hear(from, join(dir, 'none.f32'), signal).then(
					() => 'heard',
					(e: Error) => e.name
				);
			const busy = [hear(all.signal), hear(all.signal)];
			const abort = new AbortController();
			const waiting = hear(abort.signal);
			const next = hear(all.signal);
			await Bun.sleep(100);
			abort.abort();
			expect(await waiting).toBe('AbortError');
			// the programs themselves are stopped with the server
			h.stop();
			expect(await Promise.all([...busy, next])).not.toContain('heard');
		});
	});

	test('a program that can’t start is said, and tried again', async () => {
		const h = start({}, join(dir, 'nowhere'));
		await Bun.sleep(20);
		expect(h.up).toBe(false);
		expect(h.gpuError).toBeTruthy();
	});
});
