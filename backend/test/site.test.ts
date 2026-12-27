// The site beside the API (SERVE_SITE), served as GitHub Pages serves it, and only to who asks for it by its own name.

import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { get, type IncomingHttpHeaders } from 'node:http';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { SERVER_META } from '../../src/lib/remote/client';
import type { ApiError } from '../../src/lib/remote/protocol';
import { Place, sleep } from './fixtures/servers';

const FILES: Record<string, string> = {
	'site/index.html': '<!doctype html><html><head><title>Studio</title></head></html>',
	'site/quick.html': '<html><head></head>quick</html>',
	'site/licenses/index.html': '<html><head></head>licenses</html>',
	'site/dev/bench.html': '<html><head></head>runs by itself</html>',
	'site/404.html': '<html><head></head>shell</html>',
	'site/_app/immutable/app.abc123.js': 'export {}',
	'site/_app/immutable/app.abc123.css': 'a{}',
	'site/_app/immutable/ort.wasm': 'wasm',
	'site/_app/immutable/big.wasm': 'x'.repeat(9_000_001),
	'site/_app/immutable/font.woff2': 'font',
	'site/service-worker.js': 'self',
	'site/.env': 'SECRET=1',
	'secret.txt': 'secret',
	'site-other/index.html': 'other'
};

let place: Place;
let base: string;
let linked = true;
beforeAll(async () => {
	place = await Place.make();
	for (const [name, text] of Object.entries(FILES)) {
		await mkdir(dirname(join(place.dir, name)), { recursive: true });
		await writeFile(join(place.dir, name), text);
	}
	// Windows lets not everybody make links
	await symlink(join(place.dir, 'secret.txt'), join(place.dir, 'site/link.txt')).catch(
		() => (linked = false)
	);
	base = await place.serve({ LOCAL: '1', SERVE_SITE: join(place.dir, 'site') });
});
afterAll(() => place.close());

/** Asks for an address as it is written: fetch would tidy it up. */
function ask(path: string, headers: Record<string, string> = {}, method = 'GET') {
	const { hostname, port } = new URL(base);
	return new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>(
		(resolve, reject) => {
			get({ hostname, port, path, headers, method }, (res) => {
				let text = '';
				res.setEncoding('utf8').on('data', (d: string) => (text += d));
				res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }));
			}).on('error', reject);
		}
	);
}

describe('the site', () => {
	test('leaves .html out of an address, and finds a folder’s page', async () => {
		expect((await ask('/')).text).toContain('<title>Studio</title>');
		expect((await ask('/quick')).text).toContain('quick');
		expect((await ask('/quick.html')).status).toBe(200);
		const bare = await ask('/licenses?a=1');
		expect([bare.status, bare.headers.location]).toEqual([301, '/licenses/?a=1']);
		expect((await ask('/licenses/')).text).toContain('licenses');
		expect((await ask('/quick/')).status).toBe(404);
	});

	test('sends nobody to another host', async () => {
		// a browser reads "//licenses/" as a host's name
		const res = await ask('//licenses');
		expect(res.status).toBeGreaterThanOrEqual(400);
		expect(res.headers.location).toBeUndefined();
	});

	test('serves no developer page, whichever way it is asked for', async () => {
		for (const path of [
			'/dev/bench',
			'/dev/bench?run=song',
			'/dev/bench.html',
			'/DEV/bench',
			'/%64ev/bench',
			// 404.html would open the page too: the app goes by the address
			'/dev/bench/',
			'/dev/other',
			'/dev'
		]) {
			const res = await ask(path);
			expect(res.text, path).not.toMatch(/runs by itself|shell/);
			// the service worker keeps every page of the build, or none when one is missing
			expect([path, res.status]).toEqual([path, 200]);
		}
		for (const path of ['/dev%2fbench', '//dev/bench'])
			expect((await ask(path)).text, path).not.toMatch(/runs by itself|shell/);
	});

	test('answers anything else with 404.html, which shows the app’s own pages', async () => {
		const res = await ask('/no/such/page');
		expect(res.status).toBe(404);
		expect(res.headers['content-type']).toMatch(/^text\/html/);
		expect(res.text).toContain('shell');
		// also to a browser that has it from before
		expect(res.headers.etag).toBeUndefined();
		const again = await ask('/no/such/page', { 'If-None-Match': '*' });
		expect([again.status, again.text]).toEqual([404, res.text]);
	});

	test('says the right types, and keeps only what never changes', async () => {
		const type = async (path: string) => (await ask(path)).headers['content-type'];
		expect(await type('/_app/immutable/app.abc123.js')).toMatch(/^text\/javascript/);
		expect(await type('/_app/immutable/app.abc123.css')).toMatch(/^text\/css/);
		expect(await type('/_app/immutable/ort.wasm')).toBe('application/wasm');
		expect(await type('/_app/immutable/big.wasm')).toBe('application/wasm');
		expect(await type('/_app/immutable/font.woff2')).toBe('font/woff2');
		const cache = async (path: string) => (await ask(path)).headers['cache-control'];
		expect(await cache('/_app/immutable/app.abc123.js')).toContain('immutable');
		expect(await cache('/_app/immutable/big.wasm')).toContain('immutable');
		expect(await cache('/')).toBe('no-cache');
		expect(await cache('/service-worker.js')).toBe('no-cache');
		// a browser would keep that it is missing for a year, also after a build has put it back
		expect(await cache('/_app/immutable/gone.abc123.js')).toBe('no-cache');
	});

	test('hands over a large file whole', async () => {
		const res = await ask('/_app/immutable/big.wasm');
		expect([res.status, res.text.length]).toEqual([200, 9_000_001]);
		const head = await ask('/_app/immutable/big.wasm', {}, 'HEAD');
		expect([head.status, head.headers['content-length'], head.text]).toEqual([200, '9000001', '']);
		// a part of it, but not one that is nearly all
		const part = await ask('/_app/immutable/big.wasm', { Range: 'bytes=5-9' });
		expect([part.status, part.text]).toEqual([206, 'xxxxx']);
		const most = await ask('/_app/immutable/big.wasm', { Range: 'bytes=1-' });
		expect([most.status, most.text.length]).toEqual([200, 9_000_001]);
	});

	test('a page kept by the browser is asked about, not sent again', async () => {
		for (const path of ['/', '/service-worker.js', '/_app/immutable/big.wasm']) {
			const etag = (await ask(path)).headers.etag!;
			expect((await ask(path, { 'If-None-Match': etag })).status, path).toBe(304);
			expect((await ask(path, { 'If-None-Match': '"old"' })).status, path).toBe(200);
		}
	});

	test('tells its pages that this server makes songs, and touches no other file', async () => {
		expect((await ask('/quick')).text).toBe(
			`<html><head><meta name="${SERVER_META}" content="here" /></head>quick</html>`
		);
		expect((await ask('/_app/immutable/app.abc123.js')).text).toBe('export {}');
	});

	test('shows nothing outside the site, and nothing hidden', async () => {
		for (const path of [
			'/../secret.txt',
			'/%2e%2e/secret.txt',
			'/..%2fsecret.txt',
			'/%2e%2e%2fsecret.txt',
			'/_app/..%2f..%2fsecret.txt',
			'/..%5csecret.txt',
			'/..%2fsite-other/index.html',
			'//secret.txt',
			...(linked ? ['/link.txt'] : []),
			'/.env',
			'/%2eenv',
			'/index.html%00.txt',
			'/index.html::$DATA',
			'/service-worker.js.'
		]) {
			const res = await ask(path);
			expect([400, 404], path).toContain(res.status);
			expect(res.text, path).not.toMatch(/secret|SECRET|other|Studio/);
		}
		expect((await ask('/%zz')).status).toBe(400);
	});

	test('ends a connection that only waits, and none that is at something', async () => {
		const own = await place.serve({ LOCAL: '1', KEEP_ALIVE_S: '1' });
		const open = (text: string) => {
			let [said, ended] = ['', false];
			const s = connect(Number(new URL(own).port), '127.0.0.1', () => s.write(text));
			s.on('data', (d) => (said += d.toString()));
			s.on('close', () => (ended = true));
			return { is: () => [ended, said.slice(0, 12)], end: () => s.destroy() };
		};
		const silent = open('');
		const answered = open('GET /api/info HTTP/1.1\r\nHost: localhost\r\n\r\n');
		// a sound that comes slowly
		const slow = open(
			'POST /api/hear HTTP/1.1\r\nHost: localhost\r\nContent-Length: 8\r\n\r\nabcd'
		);
		await sleep(2500);
		expect(silent.is()).toEqual([true, '']);
		expect(answered.is()).toEqual([true, 'HTTP/1.1 200']);
		expect(slow.is()).toEqual([false, '']);
		slow.end();
	});

	test('has the API beside it', async () => {
		const api = await ask('/api/nothing');
		expect(api.status).toBe(404);
		expect(JSON.parse(api.text)).toMatchObject({ code: 'not-found' });
		const post = await fetch(`${base}/quick`, { method: 'POST', body: 'x' });
		expect(post.status).toBe(404);
	});

	test('answers to its own names only: a site may point its name at this machine', async () => {
		const { port } = new URL(base);
		const as = (path: string, host: string) => ask(path, { Host: `${host}:${port}` });
		for (const path of ['/', '/index.html', '/healthz', '/api/info', '/api/challenge', '/api/no'])
			expect((await as(path, 'rebound.example')).status, path).toBe(403);
		// whoever runs it for others finds what to list: its own address, not the asking page's
		const { error } = JSON.parse((await as('/api/info', 'api.example.com')).text) as ApiError;
		expect(error).toContain(`"api.example.com:${port}"`);
		expect(error).toContain("add this server's own address");
		// a name of the local network can be anybody's on it
		expect((await as('/api/info', 'somebody-elses.local')).status).toBe(403);
		for (const host of ['localhost', '127.0.0.1', '[::1]'])
			expect(JSON.parse((await as('/api/info', host)).text), host).toMatchObject({ local: true });
		expect((await as('/', 'localhost')).status).toBe(200);
		expect((await as('/healthz', 'localhost')).status).toBe(200);
	});
});
