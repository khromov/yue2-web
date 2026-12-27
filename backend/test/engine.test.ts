// The engine's process when it fails, says nothing or has nothing to do.

import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { RemoteClient } from '../../src/lib/remote/client';
import type { RemoteInfo } from '../../src/lib/remote/protocol';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import { defaultRequest } from '../../src/lib/yue2/request';
import { Place, run, sleep, until } from './fixtures/servers';

const quiet = { onQueue: () => {}, onStart: () => {}, onEvent: () => {} };
let place: Place;
beforeEach(async () => void (place = await Place.make()));
afterEach(() => place.close());

const job = (style = '', decoder: 'rs-x3-v2' | 'map-vae' = 'rs-x3-v2') => ({
	kind: 'plan' as const,
	selection: { engine: 'webgpu-gguf', model: 'ftw-4.6b', weights: 'Q6_K', decoder } as const,
	request: { ...defaultRequest(), style, lmSeed: 1, seed: 2 }
});
const alive = (id: number) => {
	try {
		return process.kill(id, 0);
	} catch {
		return false;
	}
};
/** The number of the engine's process. */
const pid = async () => Number((await place.lines('starts')).at(-1));
const infoOf = async (base: string) =>
	(await (await fetch(`${base}/api/info`)).json()) as RemoteInfo;

describe('the engine’s process', () => {
	test('takes the job along when it crashes, and the next one waits for another', async () => {
		const c = new RemoteClient(await place.serve({ LOCAL: '1' }));
		await expect(c.run(job('crash'), quiet)).rejects.toThrow(
			/Blood engine stopped unexpectedly \(exit code 3\)/
		);
		expect((await c.run(job(), quiet)).result.kind).toBe('plan');
	});

	test('takes no job and no server along when it dies with nothing to do', async () => {
		const c = new RemoteClient(await place.serve({ LOCAL: '1' }));
		await c.run(job(), quiet);
		process.kill(await pid(), 'SIGKILL');
		// it was sent before the end was known, or it waited for the next process
		const next = await c.run(job(), quiet).catch((e: Error) => e.message);
		if (typeof next === 'string') expect(next).toContain('stopped unexpectedly');
		expect((await c.run(job(), quiet)).result.kind).toBe('plan');
	});

	test('is not waited for when it doesn’t know the order', async () => {
		const c = new RemoteClient(await place.serve({ LOCAL: '1', ENGINE_SILENT_S: '1' }));
		await expect(c.run(job('deaf'), quiet)).rejects.toThrow('older than this server');
		expect((await c.run(job(), quiet)).result.kind).toBe('plan');
	});

	test('gives its memory back after a while with nothing to do, once', async () => {
		const c = new RemoteClient(await place.serve({ LOCAL: '1', ENGINE_IDLE_S: '1' }));
		await c.run(job(), quiet);
		const first = await pid();
		await until(async () => (await pid()) !== first);
		await until(() => !alive(first));
		// nothing was made since: it stays
		await sleep(1500);
		expect(await place.lines('starts')).toHaveLength(2);
	});

	test('ends with the server', async () => {
		await place.serve({ LOCAL: '1' });
		await until(async () => (await place.lines('starts'))[0] !== undefined);
		const engine = await pid();
		expect(alive(engine)).toBe(true);
		await place.close();
		await until(() => !alive(engine));
	});

	test('a refusal reaches the page without the server’s paths', async () => {
		const c = new RemoteClient(await place.serve({ LOCAL: '1' }));
		await expect(c.run(job('refuse'), quiet)).rejects.toThrow('cannot read [a server path]');
	});

	test('says that another engine does the work, to each job and to who asks later', async () => {
		const base = await place.serve({ LOCAL: '1' });
		const c = new RemoteClient(base);
		const told = async (style: string, decoder?: 'rs-x3-v2' | 'map-vae') => {
			const events: PipelineEvent[] = [];
			await c.run(job(style, decoder), { ...quiet, onEvent: (e) => events.push(e) });
			// where it isn't stays on this machine
			expect(JSON.stringify(events)).not.toContain('secret');
			return events.filter((e) => e.type === 'fallback').map((e) => e.fallback);
		};
		expect((await infoOf(base)).fallback).toBeUndefined();
		const fallback = {
			why: 'self-test',
			detail: 'the attention: ours round differently',
			engine: 'cpp'
		};
		expect(await told('unfit')).toEqual([fallback]);
		expect((await infoOf(base)).fallback).toEqual(fallback);
		// the same files stay open: the engine doesn't say it again, but this may be another visitor's
		expect(await told('')).toEqual([fallback]);
		// a split has nothing to do with it, but the model has to be opened again after one
		await c.split(new Float32Array(8), 'bs-roformer-sw', quiet);
		expect((await infoOf(base)).fallback).toEqual(fallback);
		expect(await told('unfit alone')).toEqual([{ ...fallback, engine: 'own' }]);
		expect(await told('', 'map-vae')).toEqual([]);
		expect((await infoOf(base)).fallback).toBeUndefined();
	});

	test.each([
		['', []],
		['Usage: yue2', []],
		['{"split":false,"hear":false,"missing":"no library"}', []],
		['{"split":false,"hear":true,"missing":null}', ['hears']]
	])('offers only what the program says it can do with sounds (%s)', async (says, can) => {
		await place.says(says);
		const base = await place.serve({ LOCAL: '1' });
		const info = await infoOf(base);
		expect(['splitters', 'hears'].filter((k) => k in info)).toEqual(can);
		expect(info.kinds?.includes('split')).toBe(false);
		for (const path of ['jobs/split?splitter=bs-roformer-sw', 'hear']) {
			const res = await fetch(`${base}/api/${path}`, { method: 'POST', body: new Uint8Array(8) });
			expect(res.status, path).toBe(path === 'hear' && can.length ? 200 : 422);
		}
	});

	test('shows the stages of a run in their order', async () => {
		const c = new RemoteClient(await place.serve({ LOCAL: '1' }));
		const stages: string[] = [];
		const song = { ...job('slow'), kind: 'generate' as const };
		await c.run(song, {
			...quiet,
			onEvent: (e) => e.type === 'stage' && stages.push(e.stage)
		});
		const all = 'engine load-ar score score music load-nar sound load-vae decode'.split(' ');
		// the stand-in begins a slow one twice
		expect(stages).toEqual(['engine', ...all]);
	});
});

describe('settings that can’t be stop the start, and say why', () => {
	const app = () => ({ BLOOD_APP: place.app, PREFETCH: '0', PORT: '0' });
	test.each([
		[{ BLOOD_APP: 'nowhere' }, 'BLOOD_APP: no program at'],
		[{ SERVE_SITE: '.' }, 'SERVE_SITE: no index.html in'],
		[{ ENGINE: 'webgpu' }, 'only the Blood engine'],
		[{ ALLOW_MODELS: 'ftw-4.6b:Q4_0' }, 'unknown "ftw-4.6b:Q4_0" (known: ftw-4.6b:Q6_K'],
		[{ ALLOW_DECODERS: 'vae' }, 'unknown "vae" (known: rs-x3-v2'],
		[{ POW_BITS: '99' }, 'POW_BITS must be a whole number from 0 to 32, not "99".'],
		[{ HOST: 'songs.example' }, 'HOST must be an IPv4 address']
	])('%o', (env, why) => {
		const { code, err } = run([], { ...app(), ...env }, place.dir);
		expect([code, err]).toEqual([1, expect.stringContaining(why)]);
	});

	test('fetch-models finds what is there', () => {
		const env = { ALLOW_MODELS: 'ftw-4.6b:Q6_K', ALLOW_DECODERS: 'map-vae' };
		const all = { ...app(), ...env, MODELS_DIR: join(place.dir, 'models') };
		const { code, out } = run(['fetch-models'], all, place.dir);
		expect(code).toBe(0);
		expect(out).toContain('3 files, 4.65 GB in all');
		expect(out).toContain('YuE2-Vae-F32.gguf: already here (0.53 GB)');
		expect(out).toContain('All model files are here.');
	});
});
