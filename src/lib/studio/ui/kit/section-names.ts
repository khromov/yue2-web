// Section names in narrow places: the strip, the rulers, the map of an export. The number is what tells
// two verses apart, so the word gives way to it: "Verse 2", "Vs 2", "V2", and never "Ver…".

import { kitTexts } from '../../i18n/kit';
import type { Section } from '../../model';
import { numbered, sectionNames } from '../shared/names';

/** The first of the forms that is no wider than `room`; the last one where none is. */
export const firstThatFits = (
	forms: readonly string[],
	room: number,
	widthOf: (text: string) => number
): string => forms.find((form) => widthOf(form) <= room) ?? forms.at(-1) ?? '';

/** Each section's name in full, shortened, and as its letters; the number is in all of them. */
export function sectionForms(sections: readonly Pick<Section, 'kind'>[]): readonly string[][] {
	const { t } = kitTexts;
	const numbers = numbered(sections, (s) => s.kind);
	return sectionNames(sections).map((name, i) => {
		const { kind } = sections[i];
		const n = numbers[i];
		return [
			name,
			t(`short.${kind}`) + (n === null ? '' : ` ${n}`),
			t(`letters.${kind}`) + (n ?? '')
		];
	});
}
