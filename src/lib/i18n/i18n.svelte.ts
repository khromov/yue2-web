// The UI language at run time. One reactive locale: t(), the formatters and everything that reads
// them re-render when it changes. In the browser the locale is settled when this module loads,
// before the first component renders, so a Swedish or Ukrainian visitor never sees an English
// frame (the prerendered page is an empty shell; src/app.html sets <html lang> even earlier).

import { en } from './en';
import { EXTERNAL_TEXTS, type ExternalCatalog, type ExternalText } from './external';
import {
	browserLanguages,
	detectLocale,
	isLocale,
	LOCALE_KEY,
	type Locale,
	type LocaleChoice
} from './locales';
import {
	interpolate,
	numberFormat,
	pick,
	richParts,
	type Message,
	type MessageKey,
	type Params,
	type ParamsArg,
	type RichPart
} from './messages';
import { sv, svExternal } from './sv';
import { uk, ukExternal } from './uk';

const DICTIONARIES: Record<Locale, Record<MessageKey, Message>> = { en, sv, uk };
const EXTERNAL: Record<Exclude<Locale, 'en'>, ExternalCatalog> = { sv: svExternal, uk: ukExternal };
const externalTexts = new Set<string>(EXTERNAL_TEXTS);

const state = $state<{
	/** What the switcher holds. */
	choice: LocaleChoice;
	/** The browser's language, as far as the UI has it. */
	detected: Locale;
	/** What is shown. */
	locale: Locale;
}>({ choice: 'auto', detected: 'en', locale: 'en' });

function apply() {
	state.locale = state.choice === 'auto' ? state.detected : state.choice;
	if (typeof document !== 'undefined') document.documentElement.lang = state.locale;
}

const inBrowser = typeof window !== 'undefined';

function readStored(): string | null {
	try {
		return localStorage.getItem(LOCALE_KEY);
	} catch {
		return null; // storage blocked
	}
}

function detectFromBrowser() {
	state.detected = detectLocale(null, browserLanguages(navigator));
}

if (inBrowser) {
	const stored = readStored();
	state.choice = isLocale(stored) ? stored : 'auto';
	detectFromBrowser();
	apply();
	// "Automatic" follows the browser when its language changes
	window.addEventListener('languagechange', () => {
		detectFromBrowser();
		apply();
	});
}

/** The language shown. */
export function locale(): Locale {
	return state.locale;
}

/** The switcher's value: a language the user picked, or 'auto'. */
export function localeChoice(): LocaleChoice {
	return state.choice;
}

/** The language "Automatic" resolves to. */
export function detectedLocale(): Locale {
	return state.detected;
}

/** Show this language from now on and remember it; 'auto' forgets the choice. */
export function setLocale(choice: LocaleChoice) {
	state.choice = choice;
	if (inBrowser) {
		try {
			if (choice === 'auto') localStorage.removeItem(LOCALE_KEY);
			else localStorage.setItem(LOCALE_KEY, choice);
		} catch {
			/* storage blocked: the choice lasts until the page is closed */
		}
	}
	apply();
}

/** A message in a given language (for tests and for formatting outside the current one). */
export function translate(loc: Locale, key: MessageKey, params?: Params): string {
	return interpolate(loc, pick(loc, DICTIONARIES[loc][key], params), params);
}

/** A message in the current language, with its placeholders filled. */
export function t<K extends MessageKey>(key: K, ...args: ParamsArg<K>): string {
	const params = (args as [Params?])[0];
	return translate(state.locale, key, params);
}

/** A rich message (see messages.ts) as parts for <Rich>. */
export function rich<K extends MessageKey>(key: K, ...args: ParamsArg<K>): RichPart[] {
	const params = (args as [Params?])[0];
	const loc = state.locale;
	return richParts(loc, pick(loc, DICTIONARIES[loc][key], params), params);
}

export function isMessageKey(key: string): key is MessageKey {
	return Object.hasOwn(en, key);
}

/**
 * Text another module wrote in English (an engine's description, a validation message, a
 * pipeline stage line) in the current language, when the catalog has it; otherwise as written.
 */
export function external(text: string): string {
	const loc = state.locale;
	if (loc === 'en') return text;
	if (externalTexts.has(text)) return EXTERNAL[loc][text as ExternalText];
	// the pipeline's stage lines that carry a number
	let m = /^Writing the score again \(try (\d+)\)$/.exec(text);
	if (m) return t('pipeline.scoreAgain', { n: Number(m[1]) });
	m = /^Writing the music tokens \((\d+) streams?\)$/.exec(text);
	if (m) return t('pipeline.musicStreams', { count: Number(m[1]) });
	m = /^Downloading (\S.*)$/.exec(text);
	if (m) return t('pipeline.downloading', { file: m[1] });
	return text;
}

/** Text for the UI kept in state: a message (translated when shown) or text from elsewhere. */
export type UiText = { key: MessageKey; params?: Params } | { text: string };

export function show(u: UiText): string {
	return 'key' in u ? translate(state.locale, u.key, u.params) : external(u.text);
}

/** Is this text shown in English whatever the language (an engine's own words)? */
export function shownInEnglish(u: UiText): boolean {
	return 'text' in u && state.locale !== 'en' && external(u.text) === u.text;
}

/** A number written the current language's way. */
export function formatNumber(n: number, options?: Intl.NumberFormatOptions): string {
	return numberFormat(state.locale, options).format(n);
}

/** A number with exactly this many decimals (2.4 → "2.40" / "2,40"). */
export function fixed(n: number, digits: number, loc: Locale = state.locale): string {
	return numberFormat(loc, {
		minimumFractionDigits: digits,
		maximumFractionDigits: digits
	}).format(n);
}

/** A date and time written the current language's way. */
export function formatDate(time: number, options: Intl.DateTimeFormatOptions): string {
	return new Intl.DateTimeFormat(state.locale, options).format(time);
}
