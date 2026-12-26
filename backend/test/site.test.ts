// The site beside the API (SERVE_SITE), served as GitHub Pages serves it.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SERVER_META } from '../../src/lib/remote/client';
import { Site } from '../src/site';

let dir: string;
let site: Site;
const FILES: Record<string, string> = {
	'site/index.html': '<!doctype html><html><head><title>Studio</title></head></html>',
	'site/quick.html': '<html><head></head>quick</html>',
	'site/licenses/index.html': '<html><head></head>licenses</html>',
	'site/dev/bench.html': '<html><head></head>runs by itself</html>',
	'site/404.html': '<html><head></head>shell</html>',
	'site/_app/immutable/app.abc123.js': 'export {}',
	'site/_app/immutable/app.abc123.css': 'a{}',
	'site/_app/immutable/ort.wasm': 'wasm',
	'site/_app/immutable/font.woff2': 'font',
	'site/service-worker.js': 'self',
	'site/.env': 'SECRET=1',
	'secret.txt': 'secret',
	'site-other/index.html': 'other'
};

beforeAll(async () => {
	dir = await mkdtemp(join(tmpdir(), 'yue2-site-'));
	for (const [name, text] of Object.entries(FILES)) {
		await mkdir(dirname(join(dir, name)), { recursive: true });
		await writeFile(join(dir, name), text);
	}
	await symlink(join(dir, 'secret.txt'), join(dir, 'site/link.txt'));
	site = await Site.open(join(dir, 'site'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const get = (path: string, headers: Record<string, string> = {}) =>
	site.serve(new Request(`http://localhost:8787${path}`, { headers }));

describe('Site', () => {
	test('leaves .html out of an address, and finds a folder’s page', async () => {
		expect(await (await get('/')).text()).toContain('<title>Studio</title>');
		expect(await (await get('/quick')).text()).toContain('quick');
		expect((await get('/quick.html')).status).toBe(200);
		const bare = await get('/licenses?a=1');
		expect([bare.status, bare.headers.get('location')]).toEqual([301, '/licenses/?a=1']);
		expect(await (await get('/licenses/')).text()).toContain('licenses');
		expect((await get('/quick/')).status).toBe(404);
	});

	test('sends nobody to another host', async () => {
		// a browser reads "//licenses/" as a host's name
		const res = await get('//licenses');
		expect([res.status, res.headers.get('location')]).toEqual([404, null]);
	});

	test('serves no developer page, whichever way it is asked for', async () => {
		for (const path of [
			'/dev/bench',
			'/dev/bench?run=song',
			'/dev/bench.html',
			'/DEV/bench',
			'/%64ev/bench',
			'/dev%2fbench',
			'//dev/bench',
			// 404.html would open the page too: the app goes by the address
			'/dev/bench/',
			'/dev/other',
			'/dev'
		]) {
			const res = await get(path);
			expect(await res.text(), path).not.toMatch(/runs by itself|shell/);
			// the service worker keeps every page of the build, or none when one is missing
			expect([path, res.status]).toEqual([path, 200]);
		}
	});

	test('answers anything else with 404.html, which shows the app’s own pages', async () => {
		const res = await get('/no/such/page');
		expect(res.status).toBe(404);
		expect(res.headers.get('content-type')).toMatch(/^text\/html/);
		expect(await res.text()).toContain('shell');
	});

	test('says the right types, and keeps only what never changes', async () => {
		const type = async (path: string) => (await get(path)).headers.get('content-type');
		expect(await type('/_app/immutable/app.abc123.js')).toMatch(/^text\/javascript/);
		expect(await type('/_app/immutable/app.abc123.css')).toMatch(/^text\/css/);
		expect(await type('/_app/immutable/ort.wasm')).toBe('application/wasm');
		expect(await type('/_app/immutable/font.woff2')).toBe('font/woff2');
		const cache = async (path: string) => (await get(path)).headers.get('cache-control');
		expect(await cache('/_app/immutable/app.abc123.js')).toContain('immutable');
		expect(await cache('/')).toBe('no-cache');
		expect(await cache('/service-worker.js')).toBe('no-cache');
		// a browser would keep that it is missing for a year, also after a build has put it back
		expect(await cache('/_app/immutable/gone.abc123.js')).toBe('no-cache');
	});

	test('a page kept by the browser is asked about, not sent again', async () => {
		const etag = (await get('/')).headers.get('etag')!;
		expect((await get('/', { 'If-None-Match': etag })).status).toBe(304);
		expect((await get('/', { 'If-None-Match': '"old"' })).status).toBe(200);
	});

	test('tells its pages that this server makes songs, and touches no other file', async () => {
		expect(await (await get('/quick')).text()).toBe(
			`<html><head><meta name="${SERVER_META}" content="here" /></head>quick</html>`
		);
		expect(await (await get('/_app/immutable/app.abc123.js')).text()).toBe('export {}');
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
			'/link.txt',
			'/.env',
			'/%2eenv',
			'/index.html%00.txt'
		]) {
			const res = await get(path);
			expect([path, res.status]).toEqual([path, 404]);
			expect(await res.text()).not.toMatch(/secret|SECRET|other/);
		}
		expect((await get('/%zz')).status).toBe(400);
	});

	test('refuses a folder that holds no build', () => {
		expect(Site.open(join(dir, 'site/_app'))).rejects.toThrow('SERVE_SITE');
	});
});
