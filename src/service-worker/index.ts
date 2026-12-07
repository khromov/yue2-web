// The service worker: after one online visit the app loads and runs offline. Model weights are
// not its business (OPFS, see lib/yue2/storage.ts), nor is the style vocabulary (its own cache).
// Based on https://svelte.dev/docs/kit/service-workers, with these changes:
// - only this build's files are cached, so model files never land in Cache Storage: requests
//   to other origins, with a Range header or other than GET are not even answered (routing.ts);
// - page loads go to the network first (revalidated past the HTTP cache), the precached page
//   is the fallback when offline, hung or failing;
// - onnxruntime-web's large .wasm files are cached on first use, not at install;
// - the default lifecycle (no skipWaiting): a tab of the old version keeps its files, lazy
//   chunks included, for as long as it stays open; once a version is active it deletes the
//   precaches of older versions of this deployment only (never a newer one still installing,
//   another base path's, or the vocabulary's);
// - Cache Storage failing (quota, a broken cache) never fails a request that the network can
//   answer.

import { self } from '$app/service-worker';
import { dev, version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { resolve } from '$app/paths';
import type { Path } from '$app/types';
import {
	cacheNames,
	cachePlan,
	fallbackPage,
	fallsBack,
	isCacheable,
	missingEntries,
	ownCaches,
	staleCaches,
	strategyFor,
	type Scope
} from './routing';

/** The base path with its slash: `/yue2-web/` on GitHub Pages, `/` at the root. */
const BASE = resolve('');
const CACHES = cacheNames(BASE, version);
/** A page load that hangs this long is answered from the cache (when the page is cached). */
const NAVIGATION_TIMEOUT = 5000;

// `$app/manifest` paths are relative to the base path: resolve them to the absolute pathnames
// requests arrive with (`resolve` is typed for routes, but prefixes any base-relative pathname;
// in a service worker it equals `asset` for static files)
const plan = cachePlan(
	{
		immutable: immutable.map(({ path }) => path),
		assets: assets.map(({ path }) => path),
		prerendered: prerendered.map(({ path }) => path)
	},
	(path) => resolve(path as Path)
);
/** Content-hashed: a URL never changes content, so the HTTP cache may serve them. */
const FILES = new Set(plan.files);
/** Same URL in every deployment: fetched past the HTTP cache, which may hold an older copy. */
const PAGES = plan.pages;
const ON_USE = new Set(plan.onUse);

const scope: Scope = {
	origin: self.location.origin,
	precached: new Set([...FILES, ...PAGES]),
	onUse: ON_USE,
	// SvelteKit's default appDir (vite.config.ts doesn't set one)
	immutableDir: `${BASE}_app/immutable/`
};

async function precache(paths: Iterable<string>) {
	const cache = await caches.open(CACHES.precache);
	const requests = [...paths].map((path) =>
		FILES.has(path) ? path : new Request(path, { cache: 'reload' })
	);
	await cache.addAll(requests);
}

async function deleteOldCaches() {
	for (const key of staleCaches(await caches.keys(), CACHES.prefix, version)) {
		await caches.delete(key);
	}
	// On-use files of earlier builds; one this build still uses (same hash) stays
	const onUse = await caches.open(CACHES.onUse);
	for (const request of await onUse.keys()) {
		if (!ON_USE.has(new URL(request.url).pathname)) await onUse.delete(request);
	}
}

/** Fetch again what the precache lacks (a cache emptied since install), so offline still works. */
async function refillPrecache() {
	const cache = await caches.open(CACHES.precache);
	const cached = (await cache.keys()).map((request) => new URL(request.url).pathname);
	const missing = missingEntries(scope.precached, cached);
	if (missing.length > 0) await precache(missing);
}

/** The first of these caches holding `pathname`; none when Cache Storage fails. */
async function lookUp(pathname: string, names: readonly string[]): Promise<Response | undefined> {
	try {
		for (const name of names) {
			const cached = await (await caches.open(name)).match(pathname);
			if (cached) return cached;
		}
	} catch {
		// Cache Storage unavailable or broken: the network answers
	}
	return undefined;
}

/** Keep a copy for next time. A full disk (models in OPFS share the quota) only means no copy. */
function keep(event: FetchEvent, name: string, pathname: string, response: Response) {
	if (!isCacheable(response)) return;
	const copy = response.clone(); // now, before the page reads the body
	event.waitUntil(
		caches
			.open(name)
			.then((cache) => cache.put(pathname, copy))
			.catch(() => {})
	);
}

async function cacheFirst(event: FetchEvent): Promise<Response> {
	const { pathname } = new URL(event.request.url);
	const name = ON_USE.has(pathname) ? CACHES.onUse : CACHES.precache;
	const cached = await lookUp(pathname, [name]);
	if (cached) return cached;
	// First use of an on-use file (or an entry gone missing): from the network, kept for next time
	const response = await fetch(event.request);
	keep(event, name, pathname, response);
	return response;
}

async function otherBuild(request: Request): Promise<Response> {
	// A newer worker waiting to take over has precached it; an older one may still hold it
	const names = await caches
		.keys()
		.then((keys) => ownCaches(keys, CACHES.prefix))
		.catch(() => []);
	return (await lookUp(new URL(request.url).pathname, names)) ?? fetch(request);
}

// No navigation preload: its request uses the page load's own cache mode, so it could bring an
// older deployment's page back from the HTTP cache, which the revalidation below rules out
async function networkFirst(request: Request): Promise<Response> {
	const controller = new AbortController();
	// Revalidated (a cheap conditional request): GitHub Pages lets the HTTP cache keep a page for
	// 10 minutes, and an older deployment's page would load chunks the server no longer has
	const network = fetch(request, { cache: 'no-cache', signal: controller.signal });
	network.catch(() => {}); // handled below; abandoning it after a timeout is not an error
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<'timeout'>((resolve) => {
		timer = setTimeout(() => resolve('timeout'), NAVIGATION_TIMEOUT);
	});
	let outcome: Response | 'timeout' | 'error';
	try {
		outcome = await Promise.race([network, timeout]);
	} catch {
		outcome = 'error';
	} finally {
		clearTimeout(timer);
	}
	if (outcome instanceof Response && !fallsBack(outcome.status)) return outcome;
	// Offline, hung or a server error: this version's precached page, which matches the
	// precached files it loads. Any query string (?mock) is the app's business.
	const cached = await lookUp(fallbackPage(request.url), [CACHES.precache]);
	if (cached) {
		controller.abort();
		return cached;
	}
	return outcome instanceof Response ? outcome : network;
}

// In development Vite serves unbundled modules that change with every edit, and `$app/manifest`
// is empty: the worker registers but handles nothing, so the dev server answers every request
if (!dev) {
	self.addEventListener('install', (event) => {
		event.waitUntil(precache([...FILES, ...PAGES]));
	});

	self.addEventListener('activate', (event) => {
		// Clean up, make sure the precache is whole, then control the tabs that loaded without a
		// worker (the first visit), so their files are served and kept from now on. An update
		// only activates once no tab is controlled by the old version (no skipWaiting), so this
		// never takes a page away from its own worker.
		event.waitUntil(
			Promise.allSettled([deleteOldCaches(), refillPrecache()]) // offline: still take control
				.then(() => self.clients.claim())
		);
	});

	self.addEventListener('fetch', (event) => {
		const strategy = strategyFor(event.request, scope);
		if (strategy === 'cache-first') event.respondWith(cacheFirst(event));
		else if (strategy === 'other-build') event.respondWith(otherBuild(event.request));
		else if (strategy === 'network-first') event.respondWith(networkFirst(event.request));
	});
}
