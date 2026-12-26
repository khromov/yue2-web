import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../i18n/i18n.svelte';
import { problemsOf } from './check';
import { defineTexts, type Texts } from './index';

const modules = import.meta.glob<Record<string, unknown>>(['./*.ts', '!./*.spec.ts'], {
	eager: true
});
const NOT_TEXTS = ['./index.ts', './check.ts'];

const isTexts = (v: unknown): v is Texts =>
	typeof v === 'object' && v !== null && 'dictionaries' in v && 't' in v;

const files = Object.entries(modules)
	.filter(([path]) => !NOT_TEXTS.includes(path))
	.map(([path, module]) => [path, Object.entries(module).filter(([, v]) => isTexts(v))] as const);

describe('every texts file of the studio', () => {
	it.each(files)('%s is whole in every language', (_path, texts) => {
		expect(texts.length).toBeGreaterThan(0);
		for (const [name, value] of texts)
			expect([name, problemsOf(value as Texts)]).toEqual([name, []]);
	});
});

const sample = defineTexts({
	en: {
		title: 'Stems',
		takes: { one: '{count} take of {name}', other: '{count} takes of {name}' },
		link: 'Read <a>this</a>, {name}'
	},
	sv: {
		title: 'Stems',
		takes: { one: '{count} tagning av {name}', other: '{count} tagningar av {name}' },
		link: 'Läs <a>det här</a>, {name}'
	},
	uk: {
		title: 'Стеми',
		takes: {
			one: '{count} дубль {name}',
			few: '{count} дублі {name}',
			many: '{count} дублів {name}',
			other: '{count} дубля {name}'
		},
		link: 'Прочитайте <a>це</a>, {name}'
	}
});

describe('defineTexts', () => {
	afterEach(() => setLocale('auto'));

	it('gives the text of the language shown, filled and in the right plural form', () => {
		const { t, rich, has } = sample;
		expect(t('title')).toBe('Stems');
		expect(t('takes', { count: 1, name: 'Bass' })).toBe('1 take of Bass');
		expect(t('takes', { count: 1200, name: 'Bass' })).toBe('1,200 takes of Bass');
		setLocale('uk');
		expect(t('title')).toBe('Стеми');
		expect([1, 3, 5, 21].map((count) => t('takes', { count, name: 'X' }))).toEqual([
			'1 дубль X',
			'3 дублі X',
			'5 дублів X',
			'21 дубль X'
		]);
		expect(rich('link', { name: '<b>' })).toEqual([
			{ tag: null, text: 'Прочитайте ' },
			{ tag: 'a', text: 'це' },
			{ tag: null, text: ', <b>' }
		]);
		expect([has('title'), has('toString')]).toEqual([true, false]);
	});

	it('refuses keys, placeholders and languages that don’t fit, as type errors', () => {
		// never run: svelte-check reports a @ts-expect-error that expects nothing
		const never = () => {
			// @ts-expect-error -- no such text
			sample.t('nope');
			// @ts-expect-error -- its placeholders are needed
			sample.t('takes', { count: 1 });
			// @ts-expect-error -- it has none
			sample.t('title', { name: 'x' });
			defineTexts({
				en: { a: 'A', n: { one: '1', other: '2' } },
				// @ts-expect-error -- `n` is missing
				sv: { a: 'A' },
				// @ts-expect-error -- Ukrainian needs four forms
				uk: { a: 'А', n: { one: '1', other: '2' } }
			});
		};
		expect(never).toBeTypeOf('function');
	});
});

describe('the check', () => {
	const check = (uk: Record<string, unknown>) =>
		problemsOf({
			dictionaries: {
				en: { a: 'Play {name}', n: { one: 'a bar', other: '{count} bars' } },
				sv: { a: 'Spela {name}', n: { one: 'en takt', other: '{count} takter' } },
				uk: uk as Texts['dictionaries']['uk']
			}
		});
	const n = { one: 'такт', few: '{count} такти', many: '{count} тактів', other: '{count} такту' };

	it('passes texts that are whole', () => expect(check({ a: 'Грати {name}', n })).toEqual([]));

	it.each([
		['a missing key', { n }, 'uk a: missing'],
		['a key English lacks', { a: 'Грати {name}', n, b: 'x' }, 'uk b: not in English'],
		['an empty text', { a: ' ', n }, 'uk a: empty'],
		['another placeholder', { a: 'Грати {nme}', n }, 'uk a: {nme} where English has {name}'],
		['a missing plural form', { a: 'Грати {name}', n: { one: 'такт', other: '{count}' } }, 'forms'],
		['no plural at all', { a: 'Грати {name}', n: '{count} тактів' }, 'uk n: counts in one'],
		['markup of its own', { a: '<b>Грати</b> {name}', n }, 'uk a: other markup'],
		['an emoji', { a: 'Грати {name} 🎵', n }, 'uk a: an emoji'],
		['a Russian letter', { a: 'Игры {name}', n }, 'does not have'],
		['a typewriter apostrophe', { a: "Пам'ять {name}", n }, 'U+02BC']
	])('finds %s', (_what, uk, problem) => {
		expect(check(uk).join('\n')).toContain(problem);
	});
});
