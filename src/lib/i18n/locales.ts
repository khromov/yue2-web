// The UI languages and how the one to show is chosen. Pure: no browser state, so it is unit-tested
// as is. The inline script in src/app.html repeats detectLocale() to tell, before the app loads,
// whether the page will switch from English (and hold it until then); locales.spec.ts runs that
// script against this code so the two cannot drift.

export const LOCALES = ['en', 'sv', 'uk'] as const;
export type Locale = (typeof LOCALES)[number];

/** What the language switcher holds: a language, or "follow the browser". */
export type LocaleChoice = Locale | 'auto';

export const DEFAULT_LOCALE: Locale = 'en';

/** localStorage key of the language the user picked; absent means automatic. */
export const LOCALE_KEY = 'yue2.locale';

/** Each language's name in that language, for the switcher. */
export const LOCALE_NAMES: Record<Locale, string> = {
	en: 'English',
	sv: 'Svenska',
	uk: 'Українська'
};

/** A short form of the same, for the switcher on narrow screens. */
export const LOCALE_SHORT: Record<Locale, string> = {
	en: 'EN',
	sv: 'SV',
	uk: 'УКР'
};

export function isLocale(value: unknown): value is Locale {
	return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

/** The UI language of a BCP 47 tag, by its primary language subtag: sv-FI → sv, uk-UA → uk. */
export function localeOfTag(tag: string): Locale | null {
	const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
	return isLocale(primary) ? primary : null;
}

/**
 * The language to show: the one the user picked if it is valid, else the first of the browser's
 * languages that the UI has (in the browser's order of preference), else English.
 */
export function detectLocale(
	stored: string | null | undefined,
	languages: readonly string[]
): Locale {
	if (isLocale(stored)) return stored;
	for (const tag of languages) {
		const locale = typeof tag === 'string' ? localeOfTag(tag) : null;
		if (locale) return locale;
	}
	return DEFAULT_LOCALE;
}

/**
 * The locale to write dates in: for English the browser's own default (undefined), as the UI
 * always did; otherwise the first browser language in the UI's language (sv-FI, uk-UA), else
 * the bare language.
 */
export function dateLocale(locale: Locale, languages: readonly string[]): string | undefined {
	if (locale === 'en') return undefined;
	return languages.find((tag) => localeOfTag(tag) === locale) ?? locale;
}

/** navigator.languages, or navigator.language where the list is missing or empty. */
export function browserLanguages(nav: { languages?: readonly string[]; language?: string }) {
	if (nav.languages?.length) return [...nav.languages];
	return nav.language ? [nav.language] : [];
}
