import { describe, expect, it } from 'vitest';
import {
	cacheNames,
	cachePlan,
	cachePrefix,
	fallbackPage,
	fallsBack,
	isCacheable,
	isLoadedOnUse,
	isOlderVersion,
	isPrecachedStatic,
	missingEntries,
	ownCaches,
	staleCaches,
	strategyFor,
	type RequestLike,
	type ResponseLike,
	type Scope
} from './routing';

const ORIGIN = 'https://example.github.io';
const BASE = `${ORIGIN}/yue2-web`;
const scope: Scope = {
	origin: ORIGIN,
	precached: new Set([
		'/yue2-web/',
		'/yue2-web/dev/onnx',
		'/yue2-web/robots.txt',
		'/yue2-web/_app/immutable/entry/start.abc.js',
		'/yue2-web/_app/immutable/workers/worker-def.js'
	]),
	onUse: new Set(['/yue2-web/_app/immutable/workers/assets/ort-wasm-simd-threaded.jspi-x.wasm']),
	immutableDir: '/yue2-web/_app/immutable/'
};

function request(
	url: string,
	init: { method?: string; mode?: string; headers?: HeadersInit } = {}
) {
	return {
		url,
		method: init.method ?? 'GET',
		mode: init.mode ?? 'cors',
		headers: new Headers(init.headers)
	} satisfies RequestLike;
}

describe('strategyFor', () => {
	it('serves a same-origin GET of a build file from the cache first', () => {
		expect(strategyFor(request(`${BASE}/_app/immutable/entry/start.abc.js`), scope)).toBe(
			'cache-first'
		);
		expect(strategyFor(request(`${BASE}/_app/immutable/workers/worker-def.js`), scope)).toBe(
			'cache-first'
		);
		expect(strategyFor(request(`${BASE}/robots.txt`, { mode: 'no-cors' }), scope)).toBe(
			'cache-first'
		);
	});

	it('serves a large build file from the cache first too (cached on first use)', () => {
		const wasm = `${BASE}/_app/immutable/workers/assets/ort-wasm-simd-threaded.jspi-x.wasm`;
		expect(strategyFor(request(wasm), scope)).toBe('cache-first');
	});

	it('matches build files by pathname, whatever the query string', () => {
		expect(strategyFor(request(`${BASE}/_app/immutable/entry/start.abc.js?v=1`), scope)).toBe(
			'cache-first'
		);
	});

	it('loads pages from the network first', () => {
		expect(strategyFor(request(`${BASE}/`, { mode: 'navigate' }), scope)).toBe('network-first');
		expect(strategyFor(request(`${BASE}/?mock`, { mode: 'navigate' }), scope)).toBe(
			'network-first'
		);
		expect(strategyFor(request(`${BASE}/dev/onnx`, { mode: 'navigate' }), scope)).toBe(
			'network-first'
		);
		// Even a page that isn't precached: the network answers, offline there is no fallback
		expect(strategyFor(request(`${BASE}/nowhere`, { mode: 'navigate' }), scope)).toBe(
			'network-first'
		);
	});

	it('lets cross-origin requests through: Hugging Face, a local model mirror', () => {
		const hf = 'https://huggingface.co/m-a-p/YuE2-3B/resolve/8f24312f/qwen.tiktoken';
		expect(strategyFor(request(hf), scope)).toBe('passthrough');
		expect(strategyFor(request(hf, { mode: 'cors' }), scope)).toBe('passthrough');
		const mirror = 'http://localhost:8090/m-a-p/YuE2-3B/qwen.tiktoken';
		expect(strategyFor(request(mirror), scope)).toBe('passthrough');
		// Same host, other port: another origin
		const local: Scope = { ...scope, origin: 'http://localhost:4173' };
		expect(strategyFor(request(mirror), local)).toBe('passthrough');
		// Even a path that would be precached on this origin
		expect(strategyFor(request('https://example.com/yue2-web/robots.txt'), scope)).toBe(
			'passthrough'
		);
	});

	it('lets requests with a Range header through, even for a cached file', () => {
		const range = { headers: { Range: 'bytes=0-0' } };
		expect(strategyFor(request(`${BASE}/_app/immutable/entry/start.abc.js`, range), scope)).toBe(
			'passthrough'
		);
		const wasm = `${BASE}/_app/immutable/workers/assets/ort-wasm-simd-threaded.jspi-x.wasm`;
		expect(strategyFor(request(wasm, { headers: { range: 'bytes=100-' } }), scope)).toBe(
			'passthrough'
		);
		expect(strategyFor(request(`${BASE}/`, { ...range, mode: 'navigate' }), scope)).toBe(
			'passthrough'
		);
		const hf = 'https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B/resolve/x/model.gguf';
		expect(strategyFor(request(hf, range), scope)).toBe('passthrough');
	});

	it('lets POST and other non-GET requests through', () => {
		for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
			expect(strategyFor(request(`${BASE}/robots.txt`, { method }), scope)).toBe('passthrough');
			expect(strategyFor(request(`${BASE}/`, { method, mode: 'navigate' }), scope)).toBe(
				'passthrough'
			);
		}
	});

	it('lets other same-origin requests through, uncached', () => {
		// SvelteKit's version check must reach the network
		expect(strategyFor(request(`${BASE}/_app/version.json`), scope)).toBe('passthrough');
		// A model mirror or reference dump served from this origin, without a Range header
		expect(strategyFor(request(`${BASE}/models/m-a-p/YuE2-3B/model.gguf`), scope)).toBe(
			'passthrough'
		);
		// Outside the base path, even another deployment's build files
		expect(strategyFor(request(`${ORIGIN}/robots.txt`), scope)).toBe('passthrough');
		expect(strategyFor(request(`${ORIGIN}/_app/immutable/entry/start.abc.js`), scope)).toBe(
			'passthrough'
		);
		expect(
			strategyFor(request(`${ORIGIN}/yue2-web-staging/_app/immutable/entry/start.zzz.js`), scope)
		).toBe('passthrough');
		// Not under _app/immutable: not content-hashed
		expect(strategyFor(request(`${BASE}/_app/env.js`), scope)).toBe('passthrough');
	});

	it('looks up a build file of another build in any of the app’s caches', () => {
		// A newer page (from the network) under this older worker: the newer worker has it
		expect(strategyFor(request(`${BASE}/_app/immutable/entry/start.zzz.js`), scope)).toBe(
			'other-build'
		);
		expect(strategyFor(request(`${BASE}/_app/immutable/workers/worker-new.js`), scope)).toBe(
			'other-build'
		);
		// …but never with a Range header, from another origin or other than GET
		const file = `${BASE}/_app/immutable/chunks/new.js`;
		expect(strategyFor(request(file, { headers: { Range: 'bytes=0-9' } }), scope)).toBe(
			'passthrough'
		);
		expect(strategyFor(request(file, { method: 'POST' }), scope)).toBe('passthrough');
		const elsewhere = 'https://other.example/yue2-web/_app/immutable/chunks/new.js';
		expect(strategyFor(request(elsewhere), scope)).toBe('passthrough');
		// A page load stays a page load
		expect(strategyFor(request(file, { mode: 'navigate' }), scope)).toBe('network-first');
	});
});

describe('page loads', () => {
	it('fall back to the page’s own precached copy, whatever the query string', () => {
		expect(fallbackPage(`${BASE}/?mock`)).toBe('/yue2-web/');
		expect(fallbackPage(`${BASE}/?models=http://localhost:8090`)).toBe('/yue2-web/');
		expect(fallbackPage(`${BASE}/dev/onnx#x`)).toBe('/yue2-web/dev/onnx');
	});

	it('map …/index.html to its directory’s page', () => {
		expect(fallbackPage(`${BASE}/index.html`)).toBe('/yue2-web/');
		expect(fallbackPage(`${BASE}/index.html?mock`)).toBe('/yue2-web/');
		expect(fallbackPage(`${ORIGIN}/index.html`)).toBe('/');
		expect(fallbackPage(`${BASE}/dev/index.html`)).toBe('/yue2-web/dev/');
		expect(fallbackPage(`${BASE}/notindex.html`)).toBe('/yue2-web/notindex.html');
	});

	it('fall back when offline, hung or failing, not on a real answer', () => {
		expect(fallsBack('error')).toBe(true);
		expect(fallsBack('timeout')).toBe(true);
		expect(fallsBack(500)).toBe(true);
		expect(fallsBack(502)).toBe(true);
		expect(fallsBack(503)).toBe(true);
		expect(fallsBack(200)).toBe(false);
		expect(fallsBack(304)).toBe(false);
		expect(fallsBack(404)).toBe(false);
		expect(fallsBack(0)).toBe(false); // an opaque redirect: the browser follows it
	});
});

describe('isLoadedOnUse', () => {
	it('defers onnxruntime-web .wasm files, precaches the rest', () => {
		expect(
			isLoadedOnUse('/_app/immutable/workers/assets/ort-wasm-simd-threaded.asyncify-x.wasm')
		).toBe(true);
		expect(isLoadedOnUse('/_app/immutable/assets/ort-wasm-simd-threaded.jspi.x.wasm')).toBe(true);
		expect(isLoadedOnUse('/_app/immutable/chunks/abc.js')).toBe(false);
		expect(isLoadedOnUse('/_app/immutable/assets/0.css')).toBe(false);
		expect(isLoadedOnUse('/_app/immutable/assets/geist-latin-wght-normal.x.woff2')).toBe(false);
	});
});

describe('isPrecachedStatic', () => {
	it('skips dotfiles such as .nojekyll', () => {
		expect(isPrecachedStatic('robots.txt')).toBe(true);
		expect(isPrecachedStatic('icons/favicon.png')).toBe(true);
		expect(isPrecachedStatic('.nojekyll')).toBe(false);
		expect(isPrecachedStatic('.well-known/security.txt')).toBe(false);
		expect(isPrecachedStatic('icons/.DS_Store')).toBe(false);
	});

	it('skips everything under licenses/, source archives included', () => {
		expect(isPrecachedStatic('licenses/lame/lame-3.100-arseneyr-98db548.tar.gz')).toBe(false);
		expect(isPrecachedStatic('licenses/lame/COPYING')).toBe(false);
		expect(isPrecachedStatic('licenses/README.txt')).toBe(false);
		// Only the top-level directory
		expect(isPrecachedStatic('docs/licenses/x.txt')).toBe(true);
		expect(isPrecachedStatic('licenses.txt')).toBe(true);
	});

	it('skips the license texts beside the studio’s files, not the files', () => {
		expect(isPrecachedStatic('studio/swift-f0/LICENSE.txt')).toBe(false);
		expect(isPrecachedStatic('studio/swift-f0/SOURCE.txt')).toBe(false);
		expect(isPrecachedStatic('studio/swift-f0/swift-f0-0.3.0.bin')).toBe(true);
	});
});

describe('cachePlan', () => {
	const plan = cachePlan(
		{
			immutable: [
				'_app/immutable/entry/start.abc.js',
				'_app/immutable/assets/0.css',
				'_app/immutable/workers/assets/ort-wasm-simd-threaded.jspi-x.wasm'
			],
			assets: [
				'.nojekyll',
				'robots.txt',
				'licenses/lame/lame-3.100-arseneyr-98db548.tar.gz',
				'licenses/lame/COPYING'
			],
			prerendered: ['', 'quick', 'dev/onnx']
		},
		(path) => `/yue2-web/${path}`
	);

	it('precaches the build, the pages and the static files the app needs', () => {
		expect(plan.files).toEqual([
			'/yue2-web/_app/immutable/entry/start.abc.js',
			'/yue2-web/_app/immutable/assets/0.css'
		]);
		expect(plan.pages).toEqual([
			'/yue2-web/',
			'/yue2-web/quick',
			'/yue2-web/dev/onnx',
			'/yue2-web/robots.txt'
		]);
		expect(plan.onUse).toEqual([
			'/yue2-web/_app/immutable/workers/assets/ort-wasm-simd-threaded.jspi-x.wasm'
		]);
	});

	it('leaves licenses/ to the network: not precached, not cached on use', () => {
		const planned: Scope = {
			origin: ORIGIN,
			precached: new Set([...plan.files, ...plan.pages]),
			onUse: new Set(plan.onUse),
			immutableDir: '/yue2-web/_app/immutable/'
		};
		const archive = `${BASE}/licenses/lame/lame-3.100-arseneyr-98db548.tar.gz`;
		expect(strategyFor(request(archive), planned)).toBe('passthrough');
		expect(strategyFor(request(`${BASE}/licenses/lame/COPYING`), planned)).toBe('passthrough');
		expect(strategyFor(request(`${BASE}/robots.txt`), planned)).toBe('cache-first');
	});
});

describe('isCacheable', () => {
	const response = (status: number, type = 'basic', cacheControl?: string): ResponseLike => ({
		status,
		type,
		headers: new Headers(cacheControl ? { 'Cache-Control': cacheControl } : {})
	});

	it('keeps a complete same-origin response', () => {
		expect(isCacheable(response(200))).toBe(true);
		expect(isCacheable(response(200, 'basic', 'public, max-age=600'))).toBe(true);
	});

	it('never keeps a partial, opaque, cross-origin or error response', () => {
		expect(isCacheable(response(206))).toBe(false);
		expect(isCacheable(response(0, 'opaque'))).toBe(false);
		expect(isCacheable(response(200, 'cors'))).toBe(false);
		expect(isCacheable(response(404))).toBe(false);
		expect(isCacheable(response(304))).toBe(false);
		expect(isCacheable(response(500))).toBe(false);
	});

	it('honours no-store', () => {
		expect(isCacheable(response(200, 'basic', 'no-store'))).toBe(false);
		expect(isCacheable(response(200, 'basic', 'private, No-Store'))).toBe(false);
	});
});

describe('missingEntries', () => {
	it('lists the precache entries the cache lacks', () => {
		const expected = new Set(['/a.js', '/b.css', '/']);
		expect(missingEntries(expected, ['/a.js', '/b.css', '/'])).toEqual([]);
		expect(missingEntries(expected, ['/a.js', '/other.js'])).toEqual(['/b.css', '/']);
		expect(missingEntries(expected, [])).toEqual(['/a.js', '/b.css', '/']);
	});
});

describe('caches', () => {
	const prefix = cachePrefix('/yue2-web/');

	it('name one precache per version and one on-use cache, per base path', () => {
		expect(cacheNames('/yue2-web/', '1796680526567')).toEqual({
			prefix: 'yue2-app:%2Fyue2-web%2F:',
			precache: 'yue2-app:%2Fyue2-web%2F:1796680526567',
			onUse: 'yue2-app:%2Fyue2-web%2F:on-use'
		});
		expect(cacheNames('/', '1').precache).toBe('yue2-app:%2F:1');
	});

	it('keep deployments on one origin apart, and the vocabulary out', () => {
		const keys = [
			'yue2-vocabulary',
			'yue2-app:%2Fyue2-web%2F:1',
			'yue2-app:%2Fyue2-web%2F:on-use',
			'yue2-app:%2Fyue2-web-staging%2F:1',
			'yue2-app:%2F:1'
		];
		expect(ownCaches(keys, prefix)).toEqual([
			'yue2-app:%2Fyue2-web%2F:1',
			'yue2-app:%2Fyue2-web%2F:on-use'
		]);
		expect(ownCaches(keys, cachePrefix('/'))).toEqual(['yue2-app:%2F:1']);
		// A prefix never starts another: the base path is encoded, ':' included
		expect(cachePrefix('/a/').startsWith(cachePrefix('/a'))).toBe(false);
		expect(cachePrefix('/a/:x/').startsWith(cachePrefix('/a/'))).toBe(false);
	});

	it('order SvelteKit’s default versions (build times) exactly, nothing else', () => {
		expect(isOlderVersion('1796680526567', '1796680526568')).toBe(true);
		expect(isOlderVersion('1796680526568', '1796680526567')).toBe(false);
		expect(isOlderVersion('1796680526567', '1796680526567')).toBe(false);
		expect(isOlderVersion('999999999999', '1000000000000')).toBe(true); // not string order
		// Beyond Number's exact integers
		expect(isOlderVersion('90071992547409930', '90071992547409931')).toBe(true);
		// Can't be ordered: never older
		expect(isOlderVersion('on-use', '1796680526567')).toBe(false);
		expect(isOlderVersion('abc123', '1796680526567')).toBe(false);
		expect(isOlderVersion('1', 'v2')).toBe(false);
		expect(isOlderVersion('', '1')).toBe(false);
		expect(isOlderVersion('1.5', '2')).toBe(false);
	});

	it('delete only older versions of this deployment once a version is active', () => {
		const keys = [
			'yue2-vocabulary',
			`${prefix}1000`, // older: deleted
			`${prefix}1999`, // older: deleted
			`${prefix}2000`, // this one
			`${prefix}3000`, // newer, installing while this one activates: kept
			`${prefix}on-use`,
			`${prefix}custom-name`,
			'yue2-app:%2Fyue2-web-staging%2F:1000', // another deployment
			'yue2-app:%2F:1000',
			'some-other-cache'
		];
		expect(staleCaches(keys, prefix, '2000')).toEqual([`${prefix}1000`, `${prefix}1999`]);
		// A version that can't be ordered deletes nothing
		expect(staleCaches(keys, prefix, 'custom-name')).toEqual([]);
		expect(staleCaches(['yue2-vocabulary'], prefix, '2000')).toEqual([]);
	});
});
