// Names the UI shows for things other modules name in English: the vocabulary's tag categories
// and the example songs. The tags themselves stay in English (the model reads them).

import { isMessageKey, locale, translate } from '../i18n/i18n.svelte';
import type { Example } from './examples';
import { categoryLabel } from './vocabulary';

/** A tag category in the UI language; one the dictionary does not know, as the vocabulary names it. */
export function categoryName(category: string): string {
	// the curated word list (shown until the vocabulary loads) calls its group "Instruments"
	const key = `category.${category === 'instruments' ? 'instrument' : category}`;
	return isMessageKey(key) ? translate(locale(), key) : categoryLabel(category);
}

/** An example's name in the examples menu. */
export function exampleLabel(example: Example): string {
	const key = `example.${example.id}`;
	return isMessageKey(key) ? translate(locale(), key) : example.label;
}
