import { describe, expect, it } from 'vitest';
import { setLocale } from '../../../i18n/i18n.svelte';
import { LOCALES } from '../../../i18n/locales';
import { SECTION_KINDS } from '../../model';
import { firstThatFits, sectionForms } from './section-names';

const kinds = (...all: (typeof SECTION_KINDS)[number][]) => all.map((kind) => ({ kind }));

describe('names of sections where there is little room', () => {
	it('keep the number that tells them apart, down to the letters', () => {
		const forms = sectionForms(kinds('intro', 'verse', 'chorus', 'verse'));
		expect(forms[0]).toEqual(['Intro', 'Intro', 'In']);
		expect(forms[3]).toEqual(['Verse 2', 'Vs 2', 'V2']);
	});

	it('are never the same for two sections, in any language and any form', () => {
		const all = SECTION_KINDS.flatMap((kind) => kinds(kind, kind));
		for (const locale of LOCALES) {
			setLocale(locale);
			const forms = sectionForms(all);
			for (const form of [0, 1, 2])
				expect(new Set(forms.map((f) => f[form])).size, `${locale} ${form}`).toBe(all.length);
			for (const f of forms) {
				expect(f[1].length).toBeLessThanOrEqual(f[0].length);
				expect(f[2].length).toBeLessThanOrEqual(3);
			}
		}
		setLocale('en');
	});

	it('are as long as there is room for', () => {
		const widthOf = (text: string) => text.length * 10;
		const forms = ['Verse 2', 'Vs 2', 'V2'];
		expect([70, 69, 39, 5].map((room) => firstThatFits(forms, room, widthOf))).toEqual([
			'Verse 2',
			'Vs 2',
			'V2',
			'V2'
		]);
	});
});
