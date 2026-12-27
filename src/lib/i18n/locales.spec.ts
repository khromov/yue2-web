import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HOLD_ATTRIBUTE, READY_ATTRIBUTE, release } from '../ui/hold';
import { forwardTo } from '../../routes/forward';
import { SETTINGS_KEY } from '../ui/settings';
import { sharedFragment } from '../ui/share';
import { isLoopback, MODEL_BASE_KEY, modelMirror } from '../yue2/models';
import { browserLanguages, dateLocale, detectLocale, localeOfTag, LOCALE_KEY } from './locales';

describe('detectLocale', () => {
	it.each([
		[['sv-SE'], 'sv'],
		[['sv-FI'], 'sv'],
		[['uk-UA'], 'uk'],
		[['uk'], 'uk'],
		[['en-US'], 'en'],
		[['de-DE'], 'en'],
		[[], 'en']
	] as const)('browser languages %j → %s', (languages, expected) => {
		expect(detectLocale(null, languages)).toBe(expected);
	});

	it('takes the first browser language the UI has, in the browser’s order', () => {
		expect(detectLocale(null, ['de-DE', 'fi-FI', 'sv-FI', 'uk-UA'])).toBe('sv');
		expect(detectLocale(null, ['ru-RU', 'uk-UA', 'sv-SE'])).toBe('uk');
		// English first counts as a choice: Swedish second does not override it
		expect(detectLocale(null, ['en-GB', 'sv-SE'])).toBe('en');
		expect(detectLocale(null, ['SV-se'])).toBe('sv');
		expect(detectLocale(null, ['uk_UA'])).toBe('uk');
		// a primary subtag only: "svx" or "ukr" are other languages
		expect(detectLocale(null, ['svx', 'ukr-UA'])).toBe('en');
	});

	it('a stored choice wins over the browser, in every direction', () => {
		expect(detectLocale('sv', ['uk-UA'])).toBe('sv');
		expect(detectLocale('uk', ['sv-SE'])).toBe('uk');
		expect(detectLocale('en', ['sv-SE'])).toBe('en');
		expect(detectLocale('en', ['uk-UA'])).toBe('en');
		expect(detectLocale('sv', ['en-US'])).toBe('sv');
		expect(detectLocale('uk', [])).toBe('uk');
	});

	it('ignores a stored value that is not a UI language', () => {
		expect(detectLocale('de', ['sv-SE'])).toBe('sv');
		expect(detectLocale('auto', ['uk-UA'])).toBe('uk');
		expect(detectLocale('', ['en-US'])).toBe('en');
	});

	it('falls back to navigator.language when navigator.languages is missing or empty', () => {
		expect(browserLanguages({ languages: [], language: 'uk-UA' })).toEqual(['uk-UA']);
		expect(browserLanguages({ language: 'sv-FI' })).toEqual(['sv-FI']);
		expect(browserLanguages({ languages: ['sv-SE', 'en'], language: 'sv-SE' })).toEqual([
			'sv-SE',
			'en'
		]);
		expect(browserLanguages({})).toEqual([]);
	});

	it('writes dates in the browser’s own locale for English, its region of sv or uk otherwise', () => {
		expect(dateLocale('en', ['en-GB', 'sv-SE'])).toBeUndefined();
		expect(dateLocale('sv', ['en-GB', 'sv-FI'])).toBe('sv-FI');
		expect(dateLocale('sv', ['en-GB'])).toBe('sv');
		expect(dateLocale('uk', ['uk-UA'])).toBe('uk-UA');
		expect(dateLocale('uk', [])).toBe('uk');
	});

	it('reads the primary language subtag', () => {
		expect(localeOfTag('sv-Latn-SE')).toBe('sv');
		expect(localeOfTag('en')).toBe('en');
		expect(localeOfTag('nb-NO')).toBeNull();
	});
});

const APP_HTML = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');

/** The inline script of src/app.html that runs before the page shows: the hold. */
function bootScript(): string {
	const script = [...APP_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)]
		.map((m) => m[1])
		.find((s) => s.includes(LOCALE_KEY));
	if (!script) throw new Error('no language script in app.html');
	// SvelteKit writes the way to the base path there: '.' from a page beside index.html
	return script.replaceAll('%sveltekit.assets%', '.');
}

type Listener = (event: unknown) => void;

/**
 * Run it on a stand-in page: `storage` holds the localStorage entries, or throws ('blocked');
 * `search` is the page's query string, `pathname` which page it is (Quick song unless said).
 */
function runBoot(
	storage: Record<string, string> | 'blocked',
	languages: string[] | undefined,
	{ language = '', search = '', hash = '', pathname = '/quick' } = {}
) {
	const attributes = new Map<string, string>();
	const root = {
		lang: 'en',
		offsetWidth: 0,
		setAttribute: (name: string, value: string) => void attributes.set(name, value),
		removeAttribute: (name: string) => void attributes.delete(name),
		hasAttribute: (name: string) => attributes.has(name)
	};
	const win: { __yue2Hold?: () => void } = {};
	const listeners = new Map<string, Listener>();
	const key = (type: string, capture?: boolean) => (capture ? `${type} (capture)` : type);
	let timer: { ms: number; run: () => void } | null = null;
	const replaced: string[] = [];
	const localStorage = {
		getItem(key: string) {
			if (storage === 'blocked') throw new Error('blocked');
			return storage[key] ?? null;
		}
	};
	// eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the page's own script
	const run = new Function(
		'localStorage',
		'navigator',
		'document',
		'location',
		'window',
		'addEventListener',
		'removeEventListener',
		'setTimeout',
		'clearTimeout',
		bootScript()
	) as (...args: unknown[]) => void;
	run(
		localStorage,
		{ languages, language },
		{ documentElement: root },
		{
			search,
			hash,
			pathname,
			href: `https://x.org${pathname}${search}${hash}`,
			replace: (url: string) => replaced.push(url)
		},
		win,
		(type: string, fn: Listener, capture?: boolean) => listeners.set(key(type, capture), fn),
		(type: string, fn: Listener, capture?: boolean) => {
			if (listeners.get(key(type, capture)) === fn) listeners.delete(key(type, capture));
		},
		(run: () => void, ms: number) => {
			timer = { ms, run };
			return 1;
		},
		() => (timer = null)
	);
	return {
		root,
		win,
		listeners,
		timer: () => timer,
		/** Where it sent the visitor on to. */
		replaced,
		held: () => attributes.has(HOLD_ATTRIBUTE),
		hold: () => attributes.get(HOLD_ATTRIBUTE),
		has: (name: string) => attributes.has(name),
		/** Dispatch an event to the script's listener for it. */
		fire: (type: string, event: unknown, capture?: boolean) =>
			listeners.get(key(type, capture))?.(event)
	};
}

/** A stored language only (null: none). */
const lang = (stored: string | null): Record<string, string> =>
	stored === null ? {} : { [LOCALE_KEY]: stored };

describe('the language script in app.html', () => {
	const cases: [string | null, string[]][] = [
		[null, ['sv-SE']],
		[null, ['sv-FI']],
		[null, ['uk-UA']],
		[null, ['uk']],
		[null, ['en-US']],
		[null, ['de-DE']],
		[null, []],
		[null, ['de-DE', 'uk-UA']],
		[null, ['en-GB', 'sv-SE']],
		[null, ['SV-se']],
		['sv', ['uk-UA']],
		['uk', ['sv-SE']],
		['en', ['sv-SE']],
		['de', ['sv-SE']],
		['auto', ['uk-UA']]
	];

	// The page is English until the app switches it: <html lang> stays "en" either way
	it.each(cases)(
		'holds the page exactly when detectLocale is not English (stored %j, languages %j)',
		(stored, languages) => {
			const boot = runBoot(lang(stored), languages);
			expect(boot.held()).toBe(detectLocale(stored, languages) !== 'en');
			expect(boot.root.lang).toBe('en');
		}
	);

	it('falls back to navigator.language, and survives blocked storage', () => {
		expect(runBoot({}, [], { language: 'uk-UA' }).held()).toBe(true);
		expect(runBoot({}, undefined, { language: 'sv-SE' }).held()).toBe(true);
		expect(runBoot({}, undefined, { language: 'en-GB' }).held()).toBe(false);
		expect(runBoot('blocked', ['sv-SE']).held()).toBe(true);
		expect(runBoot('blocked', undefined).held()).toBe(false);
	});
});

// The page is prerendered in English with the default settings (src/lib/ui/hold.ts): the script
// holds it hidden until the app has started exactly when the app will change what it shows
describe('the hold of app.html', () => {
	afterEach(() => vi.unstubAllGlobals());

	const cases: [string, Record<string, string> | 'blocked', string[], string, boolean][] = [
		['an English first visit: shown at once', {}, ['en-US'], '', false],
		['a browser in a language the UI lacks: English, shown at once', {}, ['de-DE'], '', false],
		['a Swedish browser: held', {}, ['sv-FI'], '', true],
		['a Ukrainian browser: held', {}, ['uk-UA'], '', true],
		['Swedish picked in the switch: held', lang('sv'), ['en-US'], '', true],
		['English picked in a Swedish browser: shown at once', lang('en'), ['sv-SE'], '', false],
		['saved settings: held', { [SETTINGS_KEY]: '{"mode":"pro"}' }, ['en-US'], '', true],
		['a model mirror: held', { [MODEL_BASE_KEY]: 'http://localhost:8090' }, ['en-US'], '', true],
		['an empty model mirror (none): shown', { [MODEL_BASE_KEY]: '' }, ['en-US'], '', false],
		['a mirror on this machine in the URL: held', {}, ['en-US'], '?models=http://[::1]:8090', true],
		[
			'a mirror elsewhere in the URL (ignored): shown',
			{},
			['en-US'],
			'?models=https://x.org',
			false
		],
		['?mock, the stand-in engine (other model sizes): held', {}, ['en-US'], '?mock', true],
		['?mock among other parameters: held', {}, ['en-US'], '?x=1&mock=', true],
		['blocked storage, English: shown at once', 'blocked', ['en-US'], '', false],
		['blocked storage, Swedish: held', 'blocked', ['sv-SE'], '', true]
	];

	it.each(cases)('%s', (_name, storage, languages, search, held) => {
		const boot = runBoot(storage, languages, { search });
		expect(boot.held()).toBe(held);
		expect(boot.has('aria-busy')).toBe(held);
		// every visitor with JavaScript is marked (buttons wait for the app: see the styles)
		expect(boot.has('data-js')).toBe(true);
		// nothing to let go of on a page that isn't held
		if (!held) {
			expect([boot.listeners.size, boot.timer(), boot.win.__yue2Hold]).toEqual([
				0,
				null,
				undefined
			]);
		}
	});

	it('holds for a share link exactly when the app finds one (src/lib/ui/share.ts)', () => {
		for (const hash of ['', '#', '#top', '#songs=x', '#song=x', '#x=1&song=', 'song=x']) {
			const boot = runBoot({}, ['en-US'], { hash });
			expect([hash, boot.held()]).toEqual([hash, sharedFragment(hash) !== null]);
		}
		// a ?models= elsewhere doesn't lose it
		expect(runBoot({}, ['en-US'], { search: '?models=x', hash: '#song=x' }).held()).toBe(true);
	});

	it('holds the front page always: the studio takes its place', () => {
		for (const pathname of ['/', '/index.html', '/yue2-web/', '/yue2-web/index.html']) {
			for (const storage of [{}, lang('en'), 'blocked'] as const) {
				const boot = runBoot(storage, ['en-US'], { pathname });
				expect([pathname, boot.hold()]).toEqual([pathname, 'studio']);
				expect(boot.has('aria-busy')).toBe(true);
				expect(boot.replaced).toEqual([]);
			}
		}
		// no other page is the front page, whatever the base path
		for (const pathname of ['/quick', '/yue2-web/quick', '/index', '/yue2-web/quick.html'])
			expect(runBoot({}, ['en-US'], { pathname }).hold()).toBeUndefined();
		// Quick song in Swedish is held, without the studio's mark
		expect(runBoot({}, ['sv-SE'], { pathname: '/quick' }).hold()).toBe('');
	});

	it('sends a share link from the front page on to Quick song, as src/routes/forward.ts does', () => {
		for (const [pathname, base] of [
			['/', '/'],
			['/index.html', '/'],
			['/yue2-web/', '/yue2-web/'],
			['/yue2-web/index.html', '/yue2-web/'],
			['/quick', '/'],
			['/yue2-web/quick', '/yue2-web/']
		]) {
			for (const search of ['', '?mock', '?mock&models=http://localhost:8090']) {
				for (const hash of ['', '#top', '#song=eJw-_', '#x=1&song=eJw', '#songs=x']) {
					const at = { pathname, search, hash };
					const to = forwardTo(at, base);
					const boot = runBoot({}, ['en-US'], at);
					expect([at, boot.replaced]).toEqual([at, to === null ? [] : [to]]);
					// nothing shows on the way
					if (to !== null) expect(boot.held()).toBe(true);
				}
			}
		}
		expect(forwardTo({ pathname: '/', search: '?mock', hash: '#song=a_b' }, '/')).toBe(
			'/quick?mock#song=a_b'
		);
		const under = { pathname: '/yue2-web/', search: '', hash: '#x=1&song=a' };
		expect(forwardTo(under, '/yue2-web/')).toBe('/yue2-web/quick#x=1&song=a');
		expect(forwardTo({ ...under, pathname: '/yue2-web/quick' }, '/yue2-web/')).toBeNull();
	});

	it('reads a ?models= mirror as src/lib/yue2/models.ts does: only one on this machine', () => {
		for (const url of [
			'http://localhost:8090',
			'http://LOCALHOST/',
			'http://127.0.0.1:8090/models/',
			'http://127.1.2.3',
			'http://[::1]:8090',
			'https://huggingface.co',
			'http://localhost.example.com',
			'http://127.0.0.1.example.com',
			'http://192.168.1.2:8090',
			'localhost:8090',
			'not a url'
		]) {
			const boot = runBoot({}, ['en-US'], { search: `?models=${encodeURIComponent(url)}` });
			expect([url, boot.held()]).toEqual([url, isLoopback(url)]);
		}
	});

	it('holds for a mirror exactly when modelMirror() of models.ts finds one, storage blocked or not', () => {
		const searches = [
			'',
			'?models=http://localhost:8090',
			'?models=http%3A%2F%2F127.0.0.1%3A8090%2F',
			'?models=https://huggingface.co',
			'?x=1&models=http://[::1]:8090'
		];
		const storages: [Record<string, string> | 'blocked', () => string | null][] = [
			[{}, () => null],
			[{ [MODEL_BASE_KEY]: 'http://localhost:9000/' }, () => 'http://localhost:9000/'],
			[
				'blocked',
				() => {
					throw new Error('blocked');
				}
			]
		];
		for (const search of searches) {
			for (const [storage, readSaved] of storages) {
				const held = runBoot(storage, ['en-US'], { search }).held();
				expect([search, storage, held]).toEqual([
					search,
					storage,
					modelMirror(search, readSaved) !== null
				]);
			}
		}
		// the link's mirror on this machine wins, and blocked storage doesn't lose it
		const blocked = () => {
			throw new Error('blocked');
		};
		expect(modelMirror('?models=http://localhost:8090/', blocked)).toBe('http://localhost:8090');
		expect(modelMirror('?models=http://localhost:8090', () => 'http://localhost:9000')).toBe(
			'http://localhost:8090'
		);
		expect(modelMirror('?models=https://x.org', () => 'http://localhost:9000/')).toBe(
			'http://localhost:9000'
		);
		expect(modelMirror('?models=https://x.org', blocked)).toBeNull();
	});

	/** A held page whose language the app had already switched, to see it set back to English. */
	function held() {
		const boot = runBoot({}, ['sv-SE']);
		expect(boot.held()).toBe(true);
		boot.root.lang = 'sv';
		return boot;
	}

	/** Shown as prerendered: English, not busy, with the script's listeners and timer gone. */
	function expectShownInEnglish(boot: ReturnType<typeof runBoot>) {
		expect(boot.held()).toBe(false);
		expect(boot.has('aria-busy')).toBe(false);
		expect(boot.root.lang).toBe('en');
		expect([boot.listeners.size, boot.timer(), boot.win.__yue2Hold]).toEqual([0, null, undefined]);
	}

	it('shows the English page at once on a script error, or a script or module preload that failed', () => {
		let boot = held();
		boot.fire('error', { target: boot.win, error: new TypeError('x is not a function') }, true);
		expectShownInEnglish(boot);
		for (const target of [{ tagName: 'SCRIPT' }, { tagName: 'LINK', rel: 'modulepreload' }]) {
			boot = held();
			boot.fire('error', { target }, true);
			expectShownInEnglish(boot);
		}
	});

	// SvelteKit's boot runs in a promise: whatever fails while the app starts is a rejection
	it('shows the English page at once on any rejection while the app starts', () => {
		for (const reason of [
			new TypeError(
				'Failed to fetch dynamically imported module: https://x.org/_app/immutable/entry/app.js'
			),
			new TypeError(
				'error loading dynamically imported module: https://x.org/_app/immutable/entry/app.js'
			),
			new TypeError('Importing a module script failed.'),
			new Error('thrown while a module ran, the app started or hydrated'),
			new TypeError("Cannot read properties of undefined (reading 'x')"),
			undefined,
			'a string'
		]) {
			const boot = held();
			boot.fire('unhandledrejection', { reason });
			expectShownInEnglish(boot);
		}
	});

	it('stays held when the service worker is refused, or an image or a stylesheet fails', () => {
		const boot = held();
		// Chromium, Safari: the registration rejects, naming the service worker
		boot.fire('unhandledrejection', {
			reason: new TypeError(
				"Failed to register a ServiceWorker for scope ('https://x.org/') with script ('https://x.org/service-worker.js'): The user denied permission to use Service Worker."
			)
		});
		// Firefox with cookies blocked: a SecurityError, rejected or thrown as the page loads
		const refused = Object.assign(new Error('The operation is insecure.'), {
			name: 'SecurityError'
		});
		boot.fire('unhandledrejection', { reason: refused });
		boot.fire('error', { target: boot.win, error: refused }, true);
		boot.fire('error', { target: { tagName: 'IMG' } }, true);
		boot.fire('error', { target: { tagName: 'LINK', rel: 'stylesheet' } }, true);
		expect(boot.held()).toBe(true);
		expect(boot.root.lang).toBe('sv');
	});

	it('shows the English page after 12 s if the app hasn’t started by then', () => {
		const boot = held();
		expect(boot.timer()?.ms).toBe(12_000);
		boot.timer()?.run();
		expectShownInEnglish(boot);
		// started in time: the timer changes nothing
		const started = held();
		started.root.setAttribute(READY_ATTRIBUTE, '');
		started.timer()?.run();
		expect(started.held()).toBe(true);
	});

	it('is stopped by release(), which shows the page in the language the app shows', () => {
		const boot = held();
		vi.stubGlobal('document', { documentElement: boot.root });
		vi.stubGlobal('window', boot.win);
		release('sv');
		expect(boot.held()).toBe(false);
		expect(boot.has('aria-busy')).toBe(false);
		expect(boot.has(READY_ATTRIBUTE)).toBe(true);
		expect(boot.root.lang).toBe('sv');
		expect([boot.listeners.size, boot.timer(), boot.win.__yue2Hold]).toEqual([0, null, undefined]);
	});

	it('gets its language back from release() after a fallback set English', () => {
		// the timer ran out between startLocale() and release(): the app is Swedish by now
		const boot = held();
		boot.timer()?.run();
		expectShownInEnglish(boot);
		vi.stubGlobal('document', { documentElement: boot.root });
		vi.stubGlobal('window', boot.win);
		release('sv');
		expect(boot.root.lang).toBe('sv');
		expect(boot.has(READY_ATTRIBUTE)).toBe(true);
	});

	it('is the attribute app.html styles: hidden, with a CSS timer as long as the script’s', () => {
		const style = APP_HTML.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
		const rule = style.match(new RegExp(`html\\[${HOLD_ATTRIBUTE}\\] body \\{([^}]*)\\}`))?.[1];
		expect(rule).toContain('visibility: hidden');
		const timer = rule?.match(/animation: ([\w-]+) 0s (\d+)s forwards/);
		expect(Number(timer?.[2]) * 1000).toBe(runBoot({}, ['sv-SE']).timer()?.ms);
		expect(style).toMatch(
			new RegExp(`@keyframes ${timer?.[1]} \\{\\s*to \\{\\s*visibility: visible;\\s*\\}`)
		);
		// buttons and selects take no click before the app has started, for visitors with JavaScript
		expect(style).toMatch(
			new RegExp(
				`html\\[data-js\\]:not\\(\\[${READY_ATTRIBUTE}\\]\\) :is\\(button, select\\) \\{\\s*pointer-events: none;`
			)
		);
	});
});
