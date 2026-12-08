// The page is prerendered in English and must hydrate in English: loading the i18n module in a
// browser applies nothing, startLocale() (after hydration) applies the visitor's language. Svelte
// would patch a page hydrated in another language without a warning, so this is checked here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALE_KEY } from './locales';

/** A Swedish browser with Ukrainian picked in the switch, every access counted. */
function stubBrowser() {
	const touched: string[] = [];
	const root = { lang: 'en' };
	const listeners: string[] = [];
	vi.stubGlobal('window', {
		addEventListener: (type: string) => {
			touched.push('window');
			listeners.push(type);
		}
	});
	vi.stubGlobal('document', {
		get documentElement() {
			touched.push('document');
			return root;
		}
	});
	vi.stubGlobal('navigator', {
		get languages() {
			touched.push('navigator');
			return ['sv-SE'];
		},
		language: 'sv-SE'
	});
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => {
			touched.push('localStorage');
			return key === LOCALE_KEY ? 'uk' : null;
		},
		setItem: () => touched.push('localStorage'),
		removeItem: () => touched.push('localStorage')
	});
	return { touched, root, listeners };
}

describe('the locale in the browser', () => {
	beforeEach(() => vi.resetModules());
	afterEach(() => vi.unstubAllGlobals());

	it('is English, untouched by the browser, until startLocale()', async () => {
		const browser = stubBrowser();
		const i18n = await import('./i18n.svelte');
		expect(i18n.locale()).toBe('en');
		expect(i18n.localeChoice()).toBe('auto');
		expect(i18n.t('compose.title')).toBe('Your song');
		expect(browser.touched).toEqual([]);

		i18n.startLocale();
		expect(i18n.locale()).toBe('uk');
		expect(i18n.localeChoice()).toBe('uk');
		expect(i18n.detectedLocale()).toBe('sv');
		expect(browser.root.lang).toBe('uk');
		expect(browser.listeners).toEqual(['languagechange']);

		// once only
		i18n.startLocale();
		expect(browser.listeners).toEqual(['languagechange']);
	});

	it('stores a language picked in the switch only once started', async () => {
		const browser = stubBrowser();
		const i18n = await import('./i18n.svelte');
		i18n.setLocale('sv');
		expect(i18n.locale()).toBe('sv');
		expect(browser.touched).toEqual([]);
	});
});
