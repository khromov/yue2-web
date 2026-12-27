// A server for everybody: the proof of work, one job a visitor, who a visitor is, and the limits. TRUST_PROXY lets one machine play
// several visitors through X-Forwarded-For.

import { readdir } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { RemoteClient } from '../../src/lib/remote/client';
import type { ApiError, RemoteInfo } from '../../src/lib/remote/protocol';
import { NATIVE_STEMS } from '../../src/lib/studio/separation/native';
import { CancelledError } from '../../src/lib/yue2/cancelled';
import { defaultRequest } from '../../src/lib/yue2/request';
import { Place, proof, until } from './fixtures/servers';

const ORIGIN = 'https://app.example';
const selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v2'
} as const;
const job = (style = 'folk') => ({
	kind: 'plan' as const,
	selection,
	request: { ...defaultRequest(), style, lmSeed: 1, seed: 2 }
});
const quiet = { onQueue: () => {}, onStart: () => {}, onEvent: () => {} };

let place: Place;
let base: string;
beforeAll(async () => {
	place = await Place.make();
	base = await place.serve({
		POW_BITS: '8',
		MAX_DURATION_S: '1',
		TRUST_PROXY: '1',
		CORS_ORIGINS: ORIGIN
	});
});
afterAll(() => place.close());

/** A client that claims the address `ip` (the server trusts one proxy). */
const clientAs = (ip: string) =>
	new RemoteClient(base, (input, init = {}) => {
		const headers = new Headers(init.headers);
		headers.set('X-Forwarded-For', ip);
		headers.set('Origin', ORIGIN);
		return fetch(input, { ...init, headers });
	});
const post = (body: unknown, ip?: string) =>
	fetch(`${base}/api/jobs`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', ...(ip && { 'X-Forwarded-For': ip }) },
		body: JSON.stringify(body)
	});
const info = async () => (await (await fetch(`${base}/api/info`)).json()) as RemoteInfo;
const inQuery = async () => new URLSearchParams(await proof(base)).toString();
/** The sounds that are kept: a split's, or one that is being taken in. */
async function sounds(): Promise<string[]> {
	const all = await readdir(join(place.dir, 'results'), { recursive: true });
	return all.filter((f) => /(mix|vocals)\.f32$/.test(f));
}

describe('a server for everybody', () => {
	test('answers CORS for its origin only', async () => {
		const pre = await fetch(`${base}/api/jobs`, {
			method: 'OPTIONS',
			headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' }
		});
		expect(pre.status).toBe(204);
		expect(pre.headers.get('access-control-allow-origin')).toBe(ORIGIN);
		expect(pre.headers.get('access-control-allow-methods')).toContain('DELETE');
		const other = await fetch(`${base}/api/info`, { headers: { Origin: 'https://evil.example' } });
		expect(other.status).toBe(403);
		expect(other.headers.get('access-control-allow-origin')).toBeNull();
	});

	test('wants a proof of work, which counts once', async () => {
		const none = await post(job(), '10.0.0.9');
		expect([none.status, await none.json()]).toMatchObject([403, { code: 'pow' }]);
		const pow = await proof(base);
		const first = await post({ ...job(), pow }, '10.0.0.9');
		expect(first.status).toBe(201);
		const again = await post({ ...job(), pow }, '10.0.0.8');
		expect(((await again.json()) as ApiError).error).toContain('already used');
		// nobody's own machine: LOCAL isn't set
		expect((await fetch(`${base}/api/release`, { method: 'POST' })).status).toBe(403);
		expect((await info()).local).toBe(false);
	});

	test('queues a second visitor behind the first, one job a visitor, and cancels', async () => {
		const [a, b] = [new AbortController(), new AbortController()];
		let started!: () => void;
		const aStarted = new Promise<void>((r) => (started = r));
		const runA = clientAs('10.0.1.1')
			.run(job('hang'), { ...quiet, onStart: () => started() }, a.signal)
			.catch((e: unknown) => e);
		await aStarted;
		const again = await post({ ...job(), pow: await proof(base) }, '10.0.1.1');
		expect([again.status, await again.json()]).toMatchObject([429, { code: 'ip-busy' }]);
		const places: number[] = [];
		const runB = clientAs('10.0.1.2')
			.run(job(), { ...quiet, onQueue: (ahead) => places.push(ahead) }, b.signal)
			.catch((e: unknown) => e);
		await until(() => places.length > 0);
		expect(places[0]).toBe(1);
		expect(await info()).toMatchObject({ waiting: 1, running: true });
		b.abort();
		a.abort();
		expect(await runA).toBeInstanceOf(CancelledError);
		expect(await runB).toBeInstanceOf(CancelledError);
		await until(async () => {
			const s = await info();
			return !s.running && s.waiting === 0;
		});
		// both places are free again
		expect((await post({ ...job(), pow: await proof(base) }, '10.0.1.1')).status).toBe(201);
	});

	test('lets a client on this machine queue more than one job', async () => {
		// no X-Forwarded-For: the peer, 127.0.0.1, is the client
		const send = async (style: string) => post({ ...job(style), pow: await proof(base) });
		const all = [await send('hang'), await send('folk')];
		expect(all.map((r) => r.status)).toEqual([201, 201]);
		for (const res of all) {
			const { id } = (await res.json()) as { id: string };
			expect((await fetch(`${base}/api/jobs/${id}`, { method: 'DELETE' })).status).toBe(204);
		}
	});

	test('refuses what it does not run or what makes no sense, in words the page can show', async () => {
		const c = clientAs('10.0.2.1');
		const other = { ...job(), selection: { ...selection, model: 'yue2-3b' as const } };
		await expect(c.run(other, quiet)).rejects.toMatchObject({ code: 'not-offered' });
		const { request } = job();
		const window = { from: 2, to: 9 };
		const render = c.render({ selection, request, tokens: [1, 2, 3], window }, quiet);
		await expect(render).rejects.toMatchObject({ code: 'bad-request' });
	});

	test('takes a sound with its proof in the address, no longer than a song', async () => {
		const visitor = new RemoteClient(base);
		const stems = await visitor.split(new Float32Array(8), 'bs-roformer-sw', quiet);
		expect(stems).toHaveLength(NATIVE_STEMS.length);
		// the page has them: nothing of it is left
		await until(async () => (await sounds()).length === 0);
		expect((await visitor.hear(new Float32Array(256))).hz).toHaveLength(1);
		// 11 s of stereo are 4.2 MB, and 0.7 MB in what the note finder hears
		const paths = { 'jobs/split?splitter=bs-roformer-sw': 6_000_000, 'hear?': 1_000_000 };
		for (const [path, long] of Object.entries(paths)) {
			const send = (query: string, body: BodyInit) =>
				fetch(`${base}/api/${path}&${query}`, {
					method: 'POST',
					body,
					...(body instanceof ReadableStream && { duplex: 'half' })
				});
			expect((await send('', new Uint8Array(8))).status, path).toBe(403);
			const once = await inQuery();
			const tooLong = await send(once, new Uint8Array(long));
			expect(tooLong.status, path).toBe(413);
			expect(((await tooLong.json()) as ApiError).error).toContain('longer than this server takes');
			expect((await send(once, new Uint8Array(8))).status, path).toBe(403);
			// the same where its length isn't said, though without the words: the page always says it
			const parts = new ReadableStream({
				start(c) {
					for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(long / 5));
					c.close();
				}
			});
			const inParts = await send(await inQuery(), parts);
			expect(inParts.status, path).toBe(413);
		}
		expect(await sounds()).toEqual([]);
	});

	test('takes one sound of a visitor at a time, from its first byte on', async () => {
		const as = { 'X-Forwarded-For': '203.0.113.7' };
		const split = async (body: BodyInit, signal?: AbortSignal) =>
			fetch(`${base}/api/jobs/split?splitter=bs-roformer-sw&${await inQuery()}`, {
				method: 'POST',
				headers: as,
				body,
				signal,
				...(body instanceof ReadableStream && { duplex: 'half' })
			});
		const gone = new AbortController();
		const slow = new ReadableStream({
			start: (c) => c.enqueue(new Uint8Array(1024)),
			pull: () => new Promise(() => {})
		});
		const first = split(slow, gone.signal).catch((e: Error) => e.name);
		let second = 0;
		await until(async () => (second = (await split(new Uint8Array(12))).status) !== 400);
		expect(second).toBe(429);
		// it breaks off: its place is another's at once
		gone.abort();
		expect(await first).toBe('AbortError');
		await until(async () => (await split(new Uint8Array(8))).status === 201);
	});

	test('knows who asks on each of several connections, whatever is sent at once', async () => {
		// two requests in one go, and a second connection between them: each is told by its own socket
		const ask = (ip: string) =>
			`GET /api/info HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Forwarded-For: ${ip}\r\n\r\n`;
		const answers = (text: string, most: number) =>
			new Promise<string>((resolve, reject) => {
				const port = Number(new URL(base).port);
				const s = connect(port, '127.0.0.1', () => s.write(text));
				let all = '';
				s.on('data', (d) => {
					all += d.toString();
					if (all.split('HTTP/1.1 ').length > most) s.end();
				});
				s.on('error', reject);
				s.on('close', () => resolve(all));
			});
		const many = await Promise.all(
			Array.from({ length: 8 }, () => answers(ask('10.1.1.1') + ask('10.1.1.2'), 2))
		);
		for (const one of many) expect(one.match(/HTTP\/1\.1 200/g)).toHaveLength(2);
	});
});

test('a visitor behind a proxy can’t pass for another, or for the owner', async () => {
	const own = await place.serve({ LOCAL: '1', TRUST_PROXY: '1' });
	/** What the server takes one for who sends these lines, as they are. */
	const local = (lines: string) =>
		new Promise<boolean>((resolve, reject) => {
			const head = `GET /api/info HTTP/1.1\r\nHost: localhost\r\n${lines}Connection: close\r\n\r\n`;
			const s = connect(Number(new URL(own).port), '127.0.0.1', () =>
				s.write(Buffer.from(head, 'latin1'))
			);
			let all = '';
			s.on('data', (d) => (all += d.toString()));
			s.on('error', reject);
			s.on('close', () => resolve((JSON.parse(all.split('\r\n\r\n')[1]) as RemoteInfo).local!));
		});
	expect(await local('X-Forwarded-For: 127.0.0.1\r\n')).toBe(true);
	// a proxy may add a line of its own below the visitor's: the last entry of all is the proxy's
	const two = 'X-Forwarded-For: 127.0.0.1\r\nx-forwarded-for: 203.0.113.9\r\n';
	expect(await local(two)).toBe(false);
	// a header that is no text is there all the same
	expect(await local('X-Real-IP: \xff\r\n')).toBe(false);
});

test('without a trusted proxy, one that is there makes a visitor of everybody', async () => {
	const own = await place.serve({ LOCAL: '1' });
	const local = async (headers: Record<string, string>) =>
		((await (await fetch(`${own}/api/info`, { headers })).json()) as RemoteInfo).local;
	expect(await local({})).toBe(true);
	expect(await local({ 'X-Forwarded-For': '127.0.0.1' })).toBe(false);
	expect(await local({ 'X-Real-IP': '203.0.113.7' })).toBe(false);
});
