// The studio's texts: one file per part (song.ts, stems.ts, …) with all three languages side by
// side, loaded with the studio and not before. Types, plurals and markup are those of the app's own
// dictionary (src/lib/i18n/messages.ts), and so is the language shown: t() follows the switch.
//
//   // stems.ts
//   export const stemsTexts = defineTexts({
//     en: { title: 'Stems', takes: { one: '{count} take', other: '{count} takes' } },
//     sv: { title: 'Stems', takes: { one: '{count} tagning', other: '{count} tagningar' } },
//     uk: { title: 'Стеми', takes: { one: '{count} дубль', few: …, many: …, other: … } }
//   });
//
//   // a component
//   const { t } = stemsTexts;
//   t('takes', { count: 3 })
//
// A key or a {placeholder} that doesn't exist is a type error, as is a language that lacks one.
// index.spec.ts checks every file here for what types can't: placeholders in the translations,
// plural forms, markup, empty texts.

import { locale } from '../../i18n/i18n.svelte';
import type { Locale } from '../../i18n/locales';
import {
	interpolate,
	pick,
	richParts,
	type DictionaryOf,
	type Message,
	type Params,
	type ParamsArgOf,
	type RichPart,
	type SourceTexts
} from '../../i18n/messages';

export type TextKey<S> = Extract<keyof S, string>;

export interface Texts<S extends SourceTexts = SourceTexts> {
	/** A text in the language shown, its placeholders filled (numbers the language's way). */
	readonly t: <K extends TextKey<S>>(key: K, ...args: ParamsArgOf<S[K]>) => string;
	/** The same as parts for <Rich> (src/lib/i18n/Rich.svelte): a text with markup or slots. */
	readonly rich: <K extends TextKey<S>>(key: K, ...args: ParamsArgOf<S[K]>) => RichPart[];
	/** For a key made at run time. */
	readonly has: (key: string) => key is TextKey<S>;
	/** For the spec. */
	readonly dictionaries: Readonly<Record<Locale, SourceTexts>>;
}

/** English gives the keys, the placeholders and which texts depend on a count. */
export function defineTexts<const S extends SourceTexts>(texts: {
	en: S;
	sv: DictionaryOf<NoInfer<S>, 'one' | 'other'>;
	uk: DictionaryOf<NoInfer<S>, 'one' | 'few' | 'many' | 'other'>;
}): Texts<S> {
	const dictionaries = texts as Record<Locale, SourceTexts>;
	const message = (loc: Locale, key: string): Message => dictionaries[loc][key];
	return {
		t: (key, ...args) => {
			const params = (args as [Params?])[0];
			const loc = locale();
			return interpolate(loc, pick(loc, message(loc, key), params), params);
		},
		rich: (key, ...args) => {
			const params = (args as [Params?])[0];
			const loc = locale();
			return richParts(loc, pick(loc, message(loc, key), params), params);
		},
		has: (key): key is TextKey<S> => Object.hasOwn(dictionaries.en, key),
		dictionaries
	};
}
