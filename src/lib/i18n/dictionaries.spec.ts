import { describe, expect, it } from 'vitest';
import { en } from './en';
import { EXTERNAL_TEXTS } from './external';
import { translate } from './i18n.svelte';
import { LOCALES, type Locale } from './locales';
import { placeholders, pluralCategory, richParts, type Message } from './messages';
import { sv, svExternal } from './sv';
import { uk, ukExternal } from './uk';

const DICTIONARIES: Record<Locale, Record<string, Message>> = { en, sv, uk };
const keys = Object.keys(en).sort();

/** Markup tags of every form of a message, sorted. */
function tags(message: Message): string[] {
	const forms = typeof message === 'string' ? [message] : Object.values(message);
	const names = new Set<string>();
	for (const f of forms) for (const m of f.matchAll(/<\/?(\w+)\/?>/g)) names.add(m[1]);
	return [...names].sort();
}

describe.each(LOCALES)('the %s dictionary', (locale) => {
	const dict = DICTIONARIES[locale];
	const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories.slice().sort();

	it('has every key of the English one, and no other', () => {
		expect(Object.keys(dict).sort()).toEqual(keys);
	});

	it('fills the same placeholders and markup as English', () => {
		for (const key of keys) {
			const message = dict[key];
			const source = en[key as keyof typeof en];
			expect(typeof message, key).toBe(typeof source);
			expect(placeholders(message), key).toEqual(placeholders(source));
			expect(tags(message), key).toEqual(tags(source));
		}
	});

	it('has exactly the plural forms of the language', () => {
		for (const key of keys) {
			const message = dict[key];
			if (typeof message === 'string') continue;
			expect(Object.keys(message).sort(), key).toEqual(categories);
		}
	});

	it('has no empty message', () => {
		for (const key of keys) {
			const message = dict[key];
			const forms = typeof message === 'string' ? [message] : Object.values(message);
			for (const f of forms) expect(f.trim(), key).not.toBe('');
		}
	});
});

describe('the external catalogs', () => {
	it.each([
		['sv', svExternal],
		['uk', ukExternal]
	] as const)('%s translates every external text', (_, catalog) => {
		expect(Object.keys(catalog).sort()).toEqual([...EXTERNAL_TEXTS].sort());
		for (const [source, text] of Object.entries(catalog)) expect(text.trim(), source).not.toBe('');
	});
});

describe('Ukrainian', () => {
	it.each([
		[1, 'one', '1 частина'],
		[2, 'few', '2 частини'],
		[5, 'many', '5 частин'],
		[11, 'many', '11 частин'],
		[21, 'one', '21 частина'],
		[22, 'few', '22 частини'],
		[25, 'many', '25 частин']
	] as const)('%i takes the %s form', (n, category, sections) => {
		expect(pluralCategory('uk', n)).toBe(category);
		expect(translate('uk', 'compose.sections', { count: n })).toBe(sections);
	});

	it('declines the other counted words the same way', () => {
		const tokens = [1, 2, 5, 11, 21, 22, 25].map((count) =>
			translate('uk', 'run.tokens', { count })
		);
		expect(tokens).toEqual([
			'1 токен',
			'2 токени',
			'5 токенів',
			'11 токенів',
			'21 токен',
			'22 токени',
			'25 токенів'
		]);
		expect(translate('uk', 'rig.layers', { count: 38 })).toBe('38 шарів');
		expect(translate('uk', 'rig.layers', { count: 22 })).toBe('22 шари');
		expect(translate('uk', 'take.steps', { count: 48 })).toBe('48 кроків');
		expect(translate('uk', 'storage.total', { count: 3 })).toBe('<size/> у 3 файлах');
		expect(translate('uk', 'storage.total', { count: 21 })).toBe('<size/> у 21 файлі');
	});

	it('writes the apostrophe as U+02BC and uses no Russian-only letters', () => {
		const all = [
			...Object.values(uk).flatMap((m) => (typeof m === 'string' ? [m] : Object.values(m))),
			...Object.values(ukExternal)
		].join('\n');
		expect(all).toMatch(/компʼютер/);
		expect(all).not.toMatch(/[а-яіїєґ]['’`][а-яіїєґ]/i);
		expect(all).not.toMatch(/[ыэъё]/i);
	});
});

describe('Swedish and English', () => {
	it('pick one or other', () => {
		expect(translate('sv', 'compose.sections', { count: 1 })).toBe('1 sektion');
		expect(translate('sv', 'compose.sections', { count: 2 })).toBe('2 sektioner');
		expect(translate('en', 'compose.sections', { count: 1 })).toBe('1 section');
		expect(translate('en', 'compose.sections', { count: 21 })).toBe('21 sections');
	});

	it('write numbers the language’s way', () => {
		expect(translate('en', 'compose.trainingTracks', { count: 109250 })).toBe(
			'109,250 training tracks'
		);
		expect(translate('sv', 'compose.trainingTracks', { count: 109250 })).toMatch(
			/^109\s250 låtar i träningsdatan$/
		);
		expect(translate('uk', 'compose.trainingTracks', { count: 109250 })).toMatch(
			/^109\s250 треків у навчальних даних$/
		);
	});
});

describe('rich messages', () => {
	it('split markup from text and fill placeholders inside each part', () => {
		expect(richParts('en', 'Using <code>{url}</code>', { url: '<repo>/<path>' })).toEqual([
			{ tag: null, text: 'Using ' },
			{ tag: 'code', text: '<repo>/<path>' }
		]);
		expect(richParts('en', '<b>Bold:</b> <url/>, after.')).toEqual([
			{ tag: 'b', text: 'Bold:' },
			{ tag: null, text: ' ' },
			{ tag: 'url', text: '' },
			{ tag: null, text: ', after.' }
		]);
	});
});
