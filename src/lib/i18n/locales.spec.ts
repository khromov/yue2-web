import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOLD_ATTRIBUTE } from '../ui/hold';
import { SETTINGS_KEY } from '../ui/settings';
import { MODEL_BASE_KEY } from '../yue2/models';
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

/** The inline script of src/app.html that runs before the page shows: <html lang> and the hold. */
function bootScript(): string {
	const script = [...APP_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)]
		.map((m) => m[1])
		.find((s) => s.includes(LOCALE_KEY));
	if (!script) throw new Error('no language script in app.html');
	return script;
}

/** Run it on a stand-in page: `storage` holds the localStorage entries, or throws ('blocked'). */
function runBoot(
	storage: Record<string, string> | 'blocked',
	languages: string[] | undefined,
	language = ''
) {
	const attributes = new Set<string>();
	const root = {
		lang: 'en',
		setAttribute: (name: string) => void attributes.add(name),
		removeAttribute: (name: string) => void attributes.delete(name)
	};
	const listeners = new Map<string, () => void>();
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
		'addEventListener',
		bootScript()
	) as (...args: unknown[]) => void;
	run(
		localStorage,
		{ languages, language },
		{ documentElement: root },
		(type: string, fn: () => void) => listeners.set(type, fn)
	);
	return { lang: root.lang, held: () => attributes.has(HOLD_ATTRIBUTE), listeners };
}

/** A stored language only (null: none). */
const lang = (stored: string | null): Record<string, string> =>
	stored === null ? {} : { [LOCALE_KEY]: stored };

describe('the <html lang> script in app.html', () => {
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

	it.each(cases)('agrees with detectLocale (stored %j, languages %j)', (stored, languages) => {
		expect(runBoot(lang(stored), languages).lang).toBe(detectLocale(stored, languages));
	});

	it('falls back to navigator.language, and survives blocked storage', () => {
		expect(runBoot({}, [], 'uk-UA').lang).toBe('uk');
		expect(runBoot({}, undefined, 'sv-SE').lang).toBe('sv');
		expect(runBoot('blocked', ['sv-SE']).lang).toBe('sv');
		expect(runBoot('blocked', undefined, undefined).lang).toBe('en');
	});
});

// The page is prerendered in English with the default settings (src/lib/ui/hold.ts): the script
// holds it hidden until the app has started exactly when the app will change what it shows
describe('the hold of app.html', () => {
	const cases: [string, Record<string, string> | 'blocked', string[], boolean][] = [
		['an English first visit: shown at once', {}, ['en-US'], false],
		['a browser in a language the UI lacks: English, shown at once', {}, ['de-DE'], false],
		['a Swedish browser: held', {}, ['sv-FI'], true],
		['a Ukrainian browser: held', {}, ['uk-UA'], true],
		['Swedish picked in the switch: held', lang('sv'), ['en-US'], true],
		['English picked in a Swedish browser: shown at once', lang('en'), ['sv-SE'], false],
		['saved settings: held', { [SETTINGS_KEY]: '{"mode":"pro"}' }, ['en-US'], true],
		['a model mirror: held', { [MODEL_BASE_KEY]: 'http://localhost:8090' }, ['en-US'], true],
		['blocked storage, English: shown at once', 'blocked', ['en-US'], false],
		['blocked storage, Swedish: held', 'blocked', ['sv-SE'], true]
	];

	it.each(cases)('%s', (_name, storage, languages, held) => {
		expect(runBoot(storage, languages).held()).toBe(held);
	});

	it('lets go when the app fails to start (an unhandled rejection)', () => {
		const boot = runBoot({}, ['sv-SE']);
		expect(boot.held()).toBe(true);
		boot.listeners.get('unhandledrejection')?.();
		expect(boot.held()).toBe(false);
		// nothing to let go of on a page that isn't held
		expect(runBoot({}, ['en-US']).listeners.size).toBe(0);
	});

	it('is the attribute app.html styles: hidden, with a timer that shows the page anyway', () => {
		const style = APP_HTML.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
		const rule = style.match(new RegExp(`html\\[${HOLD_ATTRIBUTE}\\] body \\{([^}]*)\\}`))?.[1];
		expect(rule).toContain('visibility: hidden');
		const timer = rule?.match(/animation: ([\w-]+) 0s (\d+)s forwards/);
		expect(timer).not.toBeNull();
		expect(Number(timer?.[2])).toBeLessThanOrEqual(10);
		expect(style).toMatch(
			new RegExp(`@keyframes ${timer?.[1]} \\{\\s*to \\{\\s*visibility: visible;\\s*\\}`)
		);
	});
});
