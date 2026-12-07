import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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

/** The inline script of src/app.html that sets <html lang> before the app loads. */
function bootScript(): string {
	const html = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
	const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
		.map((m) => m[1])
		.find((s) => s.includes(LOCALE_KEY));
	if (!script) throw new Error('no language script in app.html');
	return script;
}

/** Run it on a stand-in page: `stored` undefined means storage that throws (blocked). */
function runBoot(
	stored: string | null | undefined,
	languages: string[] | undefined,
	language = ''
): string {
	const root = { lang: 'en' };
	const storage = {
		getItem(key: string) {
			if (stored === undefined) throw new Error('blocked');
			return key === LOCALE_KEY ? stored : null;
		}
	};
	// eslint-disable-next-line @typescript-eslint/no-implied-eval -- runs the page's own script
	const run = new Function('localStorage', 'navigator', 'document', bootScript()) as (
		...args: unknown[]
	) => void;
	run(storage, { languages, language }, { documentElement: root });
	return root.lang;
}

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
		expect(runBoot(stored, languages)).toBe(detectLocale(stored, languages));
	});

	it('falls back to navigator.language, and survives blocked storage', () => {
		expect(runBoot(null, [], 'uk-UA')).toBe('uk');
		expect(runBoot(null, undefined, 'sv-SE')).toBe('sv');
		expect(runBoot(undefined, ['sv-SE'])).toBe('sv');
		expect(runBoot(undefined, undefined, undefined)).toBe('en');
	});
});
