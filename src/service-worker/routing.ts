// The service worker's decisions as pure functions (unit-tested in Node): which requests it
// answers and how, which build files it precaches, which responses it keeps, when a page load
// falls back to the cache and which caches are its own. The worker itself is index.ts.

/** The parts of a `Request` the routing reads; a real `Request` fits. */
export interface RequestLike {
	url: string;
	method: string;
	/** `RequestMode`: 'navigate' for a page load. */
	mode: string;
	headers: { has(name: string): boolean };
}

/** The parts of a `Response` the caching reads; a real `Response` fits. */
export interface ResponseLike {
	status: number;
	/** `ResponseType`: 'basic' for a same-origin response, 'opaque' for a no-cors one. */
	type: string;
	headers: { get(name: string): string | null };
}

export interface Scope {
	/** This app's origin. */
	origin: string;
	/** Pathnames cached at install (build output, static files, prerendered pages). */
	precached: ReadonlySet<string>;
	/** Pathnames of large build files, cached the first time they are used. */
	onUse: ReadonlySet<string>;
	/** Where the content-hashed build files of every build live: `<base>/_app/immutable/`. */
	immutableDir: string;
}

/**
 * - `cache-first`: a file of this build: from the cache, else from the network and kept;
 * - `other-build`: a content-hashed file of another build of this app (a newer page loaded from
 *   the network while this older worker still controls): from any of this app's caches, else
 *   from the network, not kept;
 * - `network-first`: a page load: from the network, else (offline, hung, server error) the
 *   precached page;
 * - `passthrough`: not handled at all: the browser fetches it as if there were no worker.
 */
export type Strategy = 'cache-first' | 'other-build' | 'network-first' | 'passthrough';

export function strategyFor(request: RequestLike, scope: Scope): Strategy {
	// POST and the like are never answered from a cache
	if (request.method !== 'GET') return 'passthrough';
	// Partial requests: the model downloads (OPFS, resumable) and media seeking. A cache can't
	// answer them and a 206 must never be stored.
	if (request.headers.has('range')) return 'passthrough';
	// Hugging Face, a local model mirror, anything that isn't this app
	if (new URL(request.url).origin !== scope.origin) return 'passthrough';
	if (request.mode === 'navigate') return 'network-first';
	const { pathname } = new URL(request.url);
	if (scope.precached.has(pathname) || scope.onUse.has(pathname)) return 'cache-first';
	// Content-hashed: any build's copy of the file is the right one
	if (pathname.startsWith(scope.immutableDir)) return 'other-build';
	// Anything else on this origin (SvelteKit's version.json, a model mirror served from here,
	// reference dumps for the dev pages): the network, never cached
	return 'passthrough';
}

/** The precached page a page load falls back to: `…/index.html` is its directory's page. */
export function fallbackPage(url: string): string {
	const { pathname } = new URL(url);
	return pathname.endsWith('/index.html') ? pathname.slice(0, -'index.html'.length) : pathname;
}

/**
 * Whether a page load is answered by the precached page instead: when the network fails, hangs
 * past the timeout, or answers with a server error. A 404 is the server's real answer.
 */
export function fallsBack(outcome: number | 'error' | 'timeout'): boolean {
	return typeof outcome !== 'number' || outcome >= 500;
}

/**
 * Build files cached on first use rather than at install. onnxruntime-web's .wasm binaries are
 * 18 MB (JSPI) and 29 MB (Asyncify), each emitted twice (for the workers, and for the dev/onnx
 * page), and 15 MB without WebGPU (the studio's note finder): 108 MB, against about 5.6 MB for the rest
 * of the build (the studio with all its tabs, and 1.4 MB of inspiration songs, precached so the search
 * works offline too). A browser runs one or two of the .wasm files, and only with the ONNX engine,
 * the stem splitters or the note finder, so each is fetched the first time it is used.
 */
export function isLoadedOnUse(path: string): boolean {
	return path.endsWith('.wasm');
}

/**
 * Files of `static/` that are not precached (paths relative to it). Not cached on use either:
 * the network serves them, online only. Add a pattern to leave out more.
 */
export const STATIC_NOT_PRECACHED: readonly RegExp[] = [
	// Dotfiles such as `.nojekyll` configure the host, which need not serve them (and one
	// missing file fails the whole install)
	/(^|\/)\./,
	// License texts and source archives (the LAME source, 1.5 MB): read online, not needed to
	// make songs offline
	/^licenses\//,
	// The same of what the studio brings along (studio/swift-f0, the 135 KB note finder itself is
	// precached: recordings become notes offline too)
	/^studio\/.*\b(LICENSE|SOURCE)\.txt$/
];

/** Whether a file of `static/` is precached at install. */
export function isPrecachedStatic(path: string): boolean {
	return !STATIC_NOT_PRECACHED.some((pattern) => pattern.test(path));
}

/** What gets precached and what is cached on use, as base-path-absolute pathnames. */
export function cachePlan(
	manifest: { immutable: string[]; assets: string[]; prerendered: string[] },
	/** Resolves a path relative to the base path. */
	url: (path: string) => string
) {
	const build = manifest.immutable.map(url);
	return {
		/** Content-hashed: a URL never changes content, so the HTTP cache may serve them. */
		files: build.filter((path) => !isLoadedOnUse(path)),
		/** Same URL in every deployment: fetched past the HTTP cache, which may hold an older copy. */
		pages: [
			...manifest.prerendered.map(url),
			...manifest.assets.filter(isPrecachedStatic).map(url)
		],
		onUse: build.filter(isLoadedOnUse)
	};
}

/** Only a complete same-origin response is kept: no 206, no opaque or error response, no no-store. */
export function isCacheable(response: ResponseLike): boolean {
	return (
		response.status === 200 &&
		response.type === 'basic' &&
		!/\bno-store\b/i.test(response.headers.get('cache-control') ?? '')
	);
}

/** Precache entries missing from the cache (to fetch again). */
export function missingEntries(expected: Iterable<string>, cached: Iterable<string>): string[] {
	const have = new Set(cached);
	return [...expected].filter((path) => !have.has(path));
}

/**
 * Every cache of this app at one base path starts with this: two deployments on one origin
 * (`/yue2-web/`, `/yue2-web-staging/`) keep apart, and other caches (the style vocabulary's,
 * `yue2-vocabulary`) never match. The base path is encoded, so one prefix can't start another.
 */
export function cachePrefix(basePath: string): string {
	return `yue2-app:${encodeURIComponent(basePath)}:`;
}

export function cacheNames(basePath: string, version: string) {
	const prefix = cachePrefix(basePath);
	return {
		prefix,
		/** The build's files and pages, one cache per deployment. */
		precache: `${prefix}${version}`,
		/** Large build files cached on use; kept across deployments while a build still uses them. */
		onUse: `${prefix}on-use`
	};
}

/** This app's caches at its base path, every version's. */
export function ownCaches(keys: readonly string[], prefix: string): string[] {
	return keys.filter((key) => key.startsWith(prefix));
}

/**
 * Whether version `a` is older than `b`. SvelteKit's default version is the build time in
 * milliseconds (digits only), compared exactly; anything else can't be ordered: not older.
 */
export function isOlderVersion(a: string, b: string): boolean {
	return /^\d+$/.test(a) && /^\d+$/.test(b) && BigInt(a) < BigInt(b);
}

/**
 * Caches to delete once `version` is active: its own precaches of older versions only. A newer
 * version's (installing while this one activates), the on-use cache, a name that can't be
 * ordered, other base paths' and other apps' caches all stay.
 */
export function staleCaches(keys: readonly string[], prefix: string, version: string): string[] {
	return ownCaches(keys, prefix).filter((key) => isOlderVersion(key.slice(prefix.length), version));
}
