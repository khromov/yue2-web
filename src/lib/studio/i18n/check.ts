// What the types of a texts file can't tell (index.spec.ts runs it over every file).

import { LOCALES } from '../../i18n/locales';
import { placeholders, type Message } from '../../i18n/messages';
import type { Texts } from './index';

const formsOf = (m: Message) => (typeof m === 'string' ? [m] : Object.values(m));

/** Markup and slots of every form of a message, sorted. */
function tags(message: Message): string[] {
	const names = new Set<string>();
	for (const f of formsOf(message)) for (const m of f.matchAll(/<\/?(\w+)\/?>/g)) names.add(m[1]);
	return [...names].sort();
}

/** What is wrong with a set of texts, a line each; none when all is well. */
export function problemsOf(texts: Pick<Texts, 'dictionaries'>): string[] {
	const problems: string[] = [];
	const { en } = texts.dictionaries;
	for (const loc of LOCALES) {
		const dict = texts.dictionaries[loc];
		const say = (key: string, what: string) => problems.push(`${loc} ${key}: ${what}`);
		const categories = new Intl.PluralRules(loc).resolvedOptions().pluralCategories;
		for (const key of Object.keys(dict)) if (!Object.hasOwn(en, key)) say(key, 'not in English');
		for (const [key, source] of Object.entries(en)) {
			const message = dict[key];
			if (message === undefined) {
				say(key, 'missing');
				continue;
			}
			if (typeof message !== typeof source) {
				say(key, 'counts in one language and not in the other');
				continue;
			}
			// compared as a whole and form by form: "{count}" may be left out of a form ("one take")
			const wanted = placeholders(source).filter((n) => n !== 'count');
			for (const form of formsOf(message)) {
				if (!form.trim()) say(key, 'empty');
				const has = placeholders(form).filter((n) => n !== 'count');
				if (has.join() !== wanted.join())
					say(key, `{${has.join()}} where English has {${wanted.join()}}`);
				if (/\p{Extended_Pictographic}/u.test(form)) say(key, 'an emoji');
			}
			if (placeholders(message).join() !== placeholders(source).join())
				say(key, 'other placeholders than in English');
			if (tags(message).join() !== tags(source).join()) say(key, 'other markup than in English');
			if (typeof message !== 'string') {
				const have = Object.keys(message).sort().join();
				if (have !== categories.slice().sort().join()) say(key, `plural forms ${have}`);
			}
			if (loc === 'uk') {
				const all = formsOf(message).join('\n');
				if (/[ыэъё]/i.test(all)) say(key, 'a letter Ukrainian does not have');
				if (/[а-яіїєґ]['’`][а-яіїєґ]/i.test(all)) say(key, 'the apostrophe is U+02BC (ʼ)');
			}
		}
	}
	return problems;
}
