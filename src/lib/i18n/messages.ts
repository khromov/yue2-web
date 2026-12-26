// Message types and the pure parts of translation: plural selection, interpolation and the small
// markup that rich messages use. The English dictionary is the source of the keys and of each
// message's parameters; the other dictionaries are typed against it.

import type { en } from './en';
import type { Locale } from './locales';

/** A message that depends on a count: one form per plural category of the language. */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Message = string | PluralForms;

/** The English texts a dictionary's keys and parameters are read from. */
export type SourceTexts = Readonly<Record<string, Message>>;

/** The forms a language's plural messages must have (Intl.PluralRules categories for integers). */
type Forms<C extends Intl.LDMLPluralRule> = Record<C, string> & PluralForms;

/** A dictionary with every key of the English `S`: a missing or extra key is a type error. */
export type DictionaryOf<S, C extends Intl.LDMLPluralRule> = {
	-readonly [K in keyof S]: S[K] extends string ? string : Forms<C>;
};

/** `{name}` placeholders of a message (plural messages also take `count`). */
type Names<S> = S extends `${string}{${infer P}}${infer Rest}` ? P | Names<Rest> : never;
export type ParamNameOf<M> = M extends string ? Names<M> : 'count' | Names<M[keyof M]>;

export type Params = Record<string, string | number>;

/** t()'s arguments after the key: none for a message without placeholders, else all of them. */
export type ParamsArgOf<M> = [ParamNameOf<M>] extends [never]
	? []
	: [params: Record<ParamNameOf<M>, string | number>];

// the same for the app's own dictionary (en.ts); the studio's are in studio/i18n
type Source = typeof en;
export type MessageKey = keyof Source;
export type Dictionary<C extends Intl.LDMLPluralRule> = DictionaryOf<Source, C>;
export type ParamName<K extends MessageKey> = ParamNameOf<Source[K]>;
export type ParamsArg<K extends MessageKey> = ParamsArgOf<Source[K]>;

const pluralRules = new Map<Locale, Intl.PluralRules>();
const numberFormats = new Map<string, Intl.NumberFormat>();

export function pluralCategory(locale: Locale, count: number): Intl.LDMLPluralRule {
	let rules = pluralRules.get(locale);
	if (!rules) pluralRules.set(locale, (rules = new Intl.PluralRules(locale)));
	return rules.select(count);
}

export function numberFormat(
	locale: Locale,
	options?: Intl.NumberFormatOptions
): Intl.NumberFormat {
	const id = `${locale}|${options ? JSON.stringify(options) : ''}`;
	let f = numberFormats.get(id);
	if (!f) numberFormats.set(id, (f = new Intl.NumberFormat(locale, options)));
	return f;
}

/** The text of a message for these parameters: the plural form for `count`, before interpolation. */
export function pick(locale: Locale, message: Message, params?: Params): string {
	if (typeof message === 'string') return message;
	const count = Number(params?.count ?? 0);
	return message[pluralCategory(locale, count)] ?? message.other;
}

/** Fill `{name}` placeholders; numbers are written the language's way (1,234.5 / 1 234,5). */
export function interpolate(locale: Locale, text: string, params?: Params): string {
	if (!params) return text;
	return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
		if (!Object.hasOwn(params, name)) return whole;
		const v = params[name];
		return typeof v === 'number' ? numberFormat(locale).format(v) : v;
	});
}

/** Placeholders of every form of a message, sorted (for the dictionary tests). */
export function placeholders(message: Message): string[] {
	const forms = typeof message === 'string' ? [message] : Object.values(message);
	const names = new Set<string>();
	for (const f of forms) for (const m of f.matchAll(/\{(\w+)\}/g)) names.add(m[1]);
	return [...names].sort();
}

/**
 * A piece of a rich message. Messages may hold `<b>…</b>`, `<em>…</em>`, `<code>…</code>` and
 * `<sup>…</sup>`, and named slots the caller renders: `<link>…</link>` or `<size/>`.
 */
export interface RichPart {
	/** null for plain text. */
	tag: string | null;
	text: string;
}

/** Split a message into its rich parts, then fill placeholders in each (values stay plain text). */
export function richParts(locale: Locale, text: string, params?: Params): RichPart[] {
	const parts: RichPart[] = [];
	const re = /<(\w+)\/>|<(\w+)>([\s\S]*?)<\/\2>/g;
	let at = 0;
	for (const m of text.matchAll(re)) {
		if (m.index > at) parts.push({ tag: null, text: text.slice(at, m.index) });
		parts.push({ tag: m[1] ?? m[2], text: m[3] ?? '' });
		at = m.index + m[0].length;
	}
	if (at < text.length) parts.push({ tag: null, text: text.slice(at) });
	return parts.map((p) => ({ tag: p.tag, text: interpolate(locale, p.text, params) }));
}

/** The plain text of a rich message (markup dropped), e.g. for a title attribute. */
export function plainText(parts: RichPart[]): string {
	return parts.map((p) => p.text).join('');
}
