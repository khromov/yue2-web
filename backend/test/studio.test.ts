// A person's own server (LOCAL=1), driven by the studio's own engine (src/lib/studio/engine/remote.ts) and the page's client.

import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RemoteClient } from '../../src/lib/remote/client';
import type { ApiError, Challenge } from '../../src/lib/remote/protocol';
import { ServerEngine } from '../../src/lib/studio/engine/remote';
import { NATIVE_STEMS } from '../../src/lib/studio/separation/native';
import type { SplitProgress } from '../../src/lib/studio/separation/types';
import { CancelledError } from '../../src/lib/yue2/cancelled';
import { defaultRequest } from '../../src/lib/yue2/request';
import { Place, sleep, until } from './fixtures/servers';

const selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q8_0',
	decoder: 'rs-x3-v1'
} as const;
const runs = { ...selection, weights: 'Q6_K', decoder: 'rs-x3-v2' } as const;
const request = (over: Partial<ReturnType<typeof defaultRequest>> = {}) => ({
	...defaultRequest(),
	abc: 'X:1\nK:C\nC|',
	seed: 7,
	lmSeed: 8,
	...over
});
const quiet = { onQueue: () => {}, onStart: () => {}, onEvent: () => {} };

let place: Place;
let base: string;
let client: RemoteClient;
let engine: ServerEngine;
let powSeen = false;

beforeAll(async () => {
	place = await Place.make();
	// a browser could never solve it: the owner isn't asked
	base = await place.serve({ LOCAL: '1', POW_BITS: '32' });
	client = new RemoteClient(base, async (input, init) => {
		const res = await fetch(input, init);
		if (input.endsWith('/challenge'))
			powSeen ||= ((await res.clone().json()) as Challenge).bits > 0;
		return res;
	});
	engine = new ServerEngine(client);
});
afterAll(() => place.close());

/** A job that never ends by itself, once the engine is at it. */
async function hang() {
	const abort = new AbortController();
	let begun!: () => void;
	const running = new Promise<void>((r) => (begun = r));
	const ended = client
		.music(
			{ selection: runs, request: request({ style: 'hang' }) },
			{ ...quiet, onEvent: () => begun() },
			abort.signal
		)
		.catch((e: unknown) => e);
	await running;
	return { abort, ended };
}
/** The folders of its jobs, and of sounds that are being taken in. */
const folders = () => readdir(join(place.dir, 'results'));
/** Those that weren't there before. One from before may go meanwhile: who left a moment ago is cleaned up after. */
const newSince = async (before: string[]) => (await folders()).filter((f) => !before.includes(f));

describe('a person’s own server', () => {
	test('says what it is, and runs a selection with the files it has', async () => {
		expect(await engine.info()).toMatchObject({
			engine: 'blood',
			local: true,
			emphasis: true,
			mock: false,
			kinds: ['plan', 'generate', 'music', 'render', 'split'],
			splitters: ['bs-roformer-sw'],
			hears: true
		});
		expect(await engine.resolve(selection)).toEqual(runs);
		expect(await engine.resolve({ ...selection, model: 'yue2-3b' })).toBeNull();
	});

	test('plans, writes and paints without a proof of work', async () => {
		const plan = await engine.plan(runs, request({ abc: '' }));
		expect(plan).toMatchObject({ score: 'X:1\nM:4/4\nK:C\nCDEF|', lmSeed: 8, attempts: 2 });
		// a token a character, which the text would not give again
		expect(plan.abcIds).toHaveLength(plan.score.length);
		const music = await engine.music({ selection: runs, request: request(), keep: [1, 2] });
		expect(music).toMatchObject({ tokens: [1, 2, 101, 102, 103], kept: 2, lmSeed: 8 });
		expect(music.timings.music?.units).toBe(3);
		const known = new Float32Array(100 * 64).fill(0.5);
		const tokens = Array.from({ length: 100 }, () => 3);
		const window = { from: 20, to: 70, known };
		const part = await engine.render({ selection: runs, request: request(), tokens, window });
		expect(part).toMatchObject({ audioFrom: 0, audioFrames: 95, seed: 7 });
		const n = 95 * 1920;
		expect(part.audio).toHaveLength(2 * n);
		// as the engine made it, past full scale and from the first sample on; the 64 samples it leaves out are silence
		const at = [0, n - 65, n - 64, n, 2 * n - 65, 2 * n - 1].map((i) => part.audio[i]);
		expect(at).toEqual([1.75, 1.75, 0, -1.5, -1.5, 0]);
		expect(part.latents).toHaveLength(50 * 64);
		expect([part.latents[0], part.latents.at(-1)]).toEqual([0.5, 0.5]);
		expect(powSeen).toBe(false);
	});

	test('draws a seed that is left open, and tells it', async () => {
		const open = request({ lmSeed: -1 });
		const { lmSeed } = await engine.music({ selection: runs, request: open });
		expect(lmSeed).toBeGreaterThanOrEqual(0);
		const last = JSON.parse((await place.lines('orders')).at(-1)!) as {
			Music: { job: { request: string } };
		};
		expect(JSON.parse(last.Music.job.request)).toMatchObject({ lm_seed: lmSeed, seed: 7 });
	});

	test('makes a whole song, finished as the page finishes one', async () => {
		const job = { kind: 'generate' as const, selection: runs, request: request() };
		const { result, wav } = await client.run({ ...job, abcIds: [55, 25] }, quiet);
		if (result.kind !== 'generate') throw new Error(result.kind);
		expect(result.result).toMatchObject({ tokens: [5, 6], frames: 2, seed: 7, truncated: true });
		// the exact ids of its score, there and back
		expect(result.result.abcIds).toEqual([55, 25]);
		expect(wav!.size).toBe(result.result.wavBytes);
		const v = new DataView(await wav!.arrayBuffer());
		// 24-bit, and the first sample faded to nothing
		expect([v.getUint16(20, true), v.getUint16(34, true)]).toEqual([1, 24]);
		expect(v.getUint32(44, true) & 0xffffff).toBe(0);
	});

	test('hands over a long song whole: its end is more than a connection takes at once', async () => {
		const job = { kind: 'generate' as const, selection: runs, request: request({ style: 'long' }) };
		const { result } = await client.run(job, quiet);
		if (result.kind !== 'generate') throw new Error(result.kind);
		expect(result.result.tokens).toHaveLength(12_000);
		expect(result.result.abcIds).toHaveLength(12_000);
		expect(result.result.score.length).toBe(18_000);
		// and a sound of 37 MB
		const tokens = Array.from({ length: 2400 }, () => 3);
		const song = await engine.render({ selection: runs, request: request(), tokens });
		expect(song.audio).toHaveLength(2 * 2400 * 1920);
		expect(song.audio.subarray(0, 2400 * 1920 - 64).every((x) => x === 1.75)).toBe(true);
	});

	test('takes a song that keeps very much', async () => {
		// more than a pipe holds at once
		const keep = Array.from({ length: 11_000 }, (_, i) => 20_000 + i);
		const long = request({ duration: 480 });
		const { tokens } = await engine.music({ selection: runs, request: long, keep });
		expect(tokens).toEqual([...keep, 101, 102, 103]);
	});

	test('makes a tag stronger, or says that its program is too old to', async () => {
		const emphasis = [{ kind: 'tag' as const, text: 'cello', weight: 1 }];
		const music = (style: string) =>
			engine.music({ selection: runs, request: request({ style }), emphasis });
		expect((await music('folk, cello')).tokens).toEqual([101, 102, 103]);
		expect(JSON.parse((await place.lines('orders')).at(-1)!)).toMatchObject({
			Emphasised: { emphasis: [{ style: 'folk', weight: 1 }] }
		});
		await expect(music('old, cello')).rejects.toThrow('older than the server');
	});

	test('takes several jobs at once and a cancel; the others go on, in the same process', async () => {
		const starts = await place.lines('starts');
		const { abort, ended } = await hang();
		// a second job of the same machine waits on the server, not refused
		const places: (number | null)[] = [];
		const next = engine.music(
			{ selection: runs, request: request() },
			{ onQueue: (n) => places.push(n) }
		);
		await until(() => places.length > 0);
		abort.abort();
		expect(await ended).toBeInstanceOf(CancelledError);
		expect((await next).tokens).toEqual([101, 102, 103]);
		expect([places[0], places.at(-1)]).toEqual([1, null]);
		expect(await place.lines('orders')).toContain('"Cancel"');
		expect(await place.lines('starts')).toEqual(starts);
	});

	test('gives the memory back when the page asks, and takes the next job', async () => {
		await engine.music({ selection: runs, request: request() });
		const before = (await place.lines('starts')).length;
		await engine.release();
		await until(async () => (await place.lines('starts')).length === before + 1);
		// nothing was made since: there is nothing to give back
		await engine.release();
		expect((await engine.music({ selection: runs, request: request() })).kept).toBe(0);
		expect(await place.lines('starts')).toHaveLength(before + 1);
	});

	test('gives the memory back at the end of a job that has it, which isn’t stopped for it', async () => {
		const before = (await place.lines('starts')).length;
		const { abort, ended } = await hang();
		let free = false;
		const freed = engine.release().then(() => (free = true));
		await sleep(300);
		expect(free).toBe(false);
		abort.abort();
		expect(await ended).toBeInstanceOf(CancelledError);
		await freed;
		await until(async () => (await place.lines('starts')).length === before + 1);
	});

	test('takes a song apart, and keeps nothing of it once the page has it', async () => {
		const before = await folders();
		const audio = Float32Array.from({ length: 96_000 }, (_, i) => Math.sin(i / 50) / 2);
		const seen: SplitProgress[] = [];
		const model = 'bs-roformer-sw';
		const { stems } = await engine.split({ audio, model, onProgress: (p) => seen.push(p) });
		expect(stems.map((s) => s.kind)).toEqual([...NATIVE_STEMS]);
		const sum = audio.map((_, i) => stems.reduce((x, s) => x + s.audio[i], 0));
		expect(sum.every((x, i) => Math.abs(x - audio[i]) < 1e-6)).toBe(true);
		expect(seen.at(-1)).toEqual({ stage: 'split', done: 2, total: 2 });
		await until(async () => (await newSince(before)).length === 0);
	});

	test('a split stops when it is cancelled, and says why it failed', async () => {
		const abort = new AbortController();
		const split = (first: number, onProgress?: (p: SplitProgress) => void) =>
			engine.split({
				audio: Float32Array.of(first, 0, 0, 0),
				model: 'bs-roformer-sw',
				onProgress,
				signal: abort.signal
			});
		await expect(split(3)).rejects.toThrow('cannot read [a server path]');
		await expect(split(4)).rejects.toThrow('not as long as the song');
		const stopped = split(2, (p) => p.stage === 'split' && abort.abort());
		await expect(stopped).rejects.toBeInstanceOf(CancelledError);
		expect((await engine.music({ selection: runs, request: request() })).kept).toBe(0);
	});

	test('says how high a sound is, to as many as ask, also while it makes a song', async () => {
		const { abort, ended } = await hang();
		const heard = await Promise.all(
			[1, 2, 3, 4, 5].map(() => client.hear(new Float32Array(600).fill(0.5)))
		);
		for (const { hz, sure } of heard)
			expect([[...hz], [...sure]]).toEqual([
				[440, 440],
				[0.75, 0.75]
			]);
		// one that fails says no more than that, and holds up nobody
		const post = (first: number, signal?: AbortSignal) =>
			fetch(`${base}/api/hear`, { method: 'POST', body: Float32Array.of(first), signal });
		const failed = await post(3);
		expect([failed.status, await failed.json()]).toMatchObject([
			500,
			{ error: 'The server failed.' }
		]);
		// nor do those who go while they are listened to
		const gone = new AbortController();
		const left = [1, 2, 3].map(() => post(2, gone.signal).catch((e: Error) => e.name));
		await sleep(300);
		gone.abort();
		expect(await Promise.all(left)).toEqual(Array(3).fill('AbortError'));
		expect((await post(0.5)).status).toBe(200);
		abort.abort();
		expect(await ended).toBeInstanceOf(CancelledError);
	});

	test('takes nothing for a sound that isn’t one, and long bodies only for sounds', async () => {
		const before = await folders();
		const status = async (path: string, body?: BodyInit) =>
			(
				await fetch(`${base}/api/${path}`, {
					method: 'POST',
					body,
					...(body instanceof ReadableStream && { duplex: 'half' })
				})
			).status;
		const split = 'jobs/split?splitter=bs-roformer-sw';
		expect(await status('hear', new Uint8Array(1024))).toBe(200);
		expect(await status(split)).toBe(400);
		expect(await status(split, new Uint8Array(12))).toBe(400);
		expect(await status('hear', new Uint8Array(6))).toBe(400);
		expect(await status('jobs/split?splitter=htdemucs', new Uint8Array(8))).toBe(422);
		expect(await status('jobs/split', new Uint8Array(8))).toBe(422);
		const long = ' '.repeat(1_100_000);
		expect(await status('jobs', long)).toBe(413);
		// however long: the most the server leaves to itself, and more than that
		expect(await status('jobs', ' '.repeat(9_000_000))).toBe(413);
		const parts = new ReadableStream({
			start(c) {
				c.enqueue(new TextEncoder().encode(long));
				c.close();
			}
		});
		expect(await status('jobs', parts)).toBe(413);
		expect(await newSince(before)).toEqual([]);
	});

	test('another site’s page gets nothing from it', async () => {
		const evil = { Origin: 'https://evil.example' };
		expect((await fetch(`${base}/api/info`, { headers: evil })).status).toBe(403);
		const post = { method: 'POST', headers: evil, body: '{}' };
		for (const path of ['jobs', 'release', 'hear', 'jobs/split?splitter=bs-roformer-sw'])
			expect((await fetch(`${base}/api/${path}`, post)).status, path).toBe(403);
		// a page of this machine on another port (the dev server) does
		const dev = { Origin: 'http://localhost:5173' };
		const res = await fetch(`${base}/api/info`, { headers: dev });
		expect(res.headers.get('access-control-allow-origin')).toBe(dev.Origin);
	});

	test('keeps each job’s files in a folder of its own', async () => {
		const all = await folders();
		expect(all.length).toBeGreaterThan(3);
		expect(all.every((f) => /^[0-9a-f-]{36}$/.test(f))).toBe(true);
		// lyrics and songs are in them, for no other user of this machine to read
		// (Windows has no such modes: a folder there is as open as the one it is in)
		if (process.platform !== 'win32')
			for (const f of all)
				expect((await stat(join(place.dir, 'results', f))).mode & 0o077, f).toBe(0);
	});

	test('says when a job is unknown', async () => {
		for (const what of ['events', 'audio', 'latents', 'stems/vocals']) {
			const res = await fetch(`${base}/api/jobs/nope/${what}`);
			expect([what, res.status]).toEqual([what, 404]);
			expect(((await res.json()) as ApiError).code).toBe('not-found');
		}
		const gone = await fetch(`${base}/api/jobs/nope`, { method: 'DELETE' });
		expect(gone.status).toBe(404);
		// it serves no site
		expect((await fetch(`${base}/`)).status).toBe(404);
	});
});
