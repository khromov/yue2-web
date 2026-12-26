import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../i18n/i18n.svelte';
import { dbShort, dbSpoken, panShort, panSpoken } from './level-text';

afterEach(() => setLocale('auto'));

describe('levels in words', () => {
	it('have a sign and one decimal, silence its own', () => {
		expect([0, -0.04, -6, 2.25, -60, -Infinity, NaN].map(dbShort)).toEqual([
			'0.0',
			'0.0',
			'−6.0',
			'+2.3',
			'−∞',
			'−∞',
			'−∞'
		]);
		expect([dbSpoken(-6), dbSpoken(-60)]).toEqual(['−6.0 dB', 'silent']);
		setLocale('uk');
		expect([dbSpoken(-6), dbSpoken(-60)]).toEqual(['−6,0 дБ', 'тиша']);
	});

	it('say the side and how far', () => {
		expect([0, -0.3, 1, 0.004].map(panShort)).toEqual(['C', 'L30', 'R100', 'C']);
		expect(panSpoken(-0.3)).toBe('30 % left');
		setLocale('sv');
		expect([panShort(-0.3), panSpoken(0.3)]).toEqual(['V30', '30 % höger']);
	});
});
