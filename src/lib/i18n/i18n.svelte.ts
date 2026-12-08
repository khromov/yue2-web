// The UI language at run time. One reactive locale: t(), the formatters and everything that reads
// them re-render when it changes.
//
// The page is prerendered in English, and the browser hydrates it in English too: until
// startLocale() runs (src/routes/+layout.svelte, once the page is mounted) the locale is English
// and nothing here reads the browser. A Swedish or Ukrainian visitor still never sees English:
// src/app.html sets <html lang> before the page shows and holds the page hidden until the app has
// switched (src/lib/ui/hold.ts).

import { en } from './en';
import { EXTERNAL_TEXTS, type ExternalCatalog, type ExternalText } from './external';
import {
	browserLanguages,
	dateLocale,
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

/** Set by startLocale(): only then does this module touch the page, storage or the browser. */
let started = false;
/** The browser's languages, as read by startLocale() (none on the server). */
let languages: string[] = [];

function apply() {
	state.locale = state.choice === 'auto' ? state.detected : state.choice;
	if (started) document.documentElement.lang = state.locale;
}

function readStored(): string | null {
	try {
		return localStorage.getItem(LOCALE_KEY);
	} catch {
		return null; // storage blocked
	}
}

function detectFromBrowser() {
	languages = browserLanguages(navigator);
	state.detected = detectLocale(null, languages);
}

/**
 * Show the visitor's language: the one picked in the switch, else the browser's (as src/app.html
 * already chose it for <html lang>). In the browser only, after hydration: the page hydrates in
 * English, as it was prerendered. Runs once.
 */
export function startLocale() {
	if (started) return;
	started = true;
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
	if (started) {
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

/** The towers and the decoder as the engines name them in their progress lines. */
const PARTS = {
	'music tower': 'Music',
	'sound tower': 'Sound',
	decoder: 'Decoder'
} as const;
type Part = (typeof PARTS)[keyof typeof PARTS];
const partOf = (name: string): Part => PARTS[name.toLowerCase() as keyof typeof PARTS];

/** The engine worker adds this when the GPU device was lost during a run. */
const DEVICE_LOST = ` ${translate('en', 'error.deviceLost')}`;

/** Lines that carry a number, a file or a graph name, with the message that translates them. */
const PATTERNS: [RegExp, (m: RegExpExecArray) => string][] = [
	// the pipeline
	[/^Writing the score again \(try (\d+)\)$/, (m) => t('pipeline.scoreAgain', { n: Number(m[1]) })],
	[
		/^Writing the music tokens \((\d+) streams?\)$/,
		(m) => t('pipeline.musicStreams', { count: Number(m[1]) })
	],
	// the webgpu-gguf engine's loads
	[/^Downloading (\S.*)$/, (m) => t('pipeline.downloading', { file: m[1] })],
	[
		/^Uploading the (music tower|sound tower|decoder) \((.+)\)$/,
		(m) => t(`pipeline.upload${partOf(m[1])}`, { file: m[2] })
	],
	// the ONNX engine's loads: "Music tower: <graph>", "Music tower: uploading <graph>"
	[
		/^(Music tower|Sound tower|Decoder): uploading (.+)$/,
		(m) => t(`pipeline.graphUpload${partOf(m[1])}`, { graph: m[2] })
	],
	[
		/^(Music tower|Sound tower|Decoder): (.+)$/,
		(m) => t(`pipeline.graph${partOf(m[1])}`, { graph: m[2] })
	],
	// the worker
	[/^Unknown engine “(.+)”\.$/, (m) => t('error.unknownEngine', { id: m[1] })]
];

/**
 * Text another module wrote in English (an engine's description or progress line, a validation
 * message, a pipeline stage line, a worker error) in the current language, when the catalog or
 * a pattern has it; otherwise as written.
 */
export function external(text: string): string {
	const loc = state.locale;
	if (loc === 'en') return text;
	if (externalTexts.has(text)) return EXTERNAL[loc][text as ExternalText];
	if (text.endsWith(DEVICE_LOST)) {
		return `${external(text.slice(0, -DEVICE_LOST.length))} ${t('error.deviceLost')}`;
	}
	for (const [re, translated] of PATTERNS) {
		const m = re.exec(text);
		if (m) return translated(m);
	}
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

/**
 * A date and time written the current language's way, in the browser's region of it: the
 * browser's own locale for English (en-GB, en-US…), sv-FI or uk-UA when the browser lists one.
 */
export function formatDate(time: number, options: Intl.DateTimeFormatOptions): string {
	try {
		return new Intl.DateTimeFormat(dateLocale(state.locale, languages), options).format(time);
	} catch {
		return new Intl.DateTimeFormat(state.locale, options).format(time); // a malformed tag
	}
}
