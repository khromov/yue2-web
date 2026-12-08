// Names the UI shows for things other modules name in English: the vocabulary's tag categories,
// the example songs and, in simple mode, the models. The tags themselves stay in English (the
// model reads them).

import { isMessageKey, locale, translate } from '../i18n/i18n.svelte';
import type { MessageKey } from '../i18n/messages';
import type { ModelFamily } from '../yue2/backend';
import type { Example } from './examples';
import { categoryLabel } from './vocabulary';

/** Simple mode's names for the models: what the choice means, not what the model is. */
const PLAIN_MODELS: Record<ModelFamily, { name: MessageKey; note: MessageKey }> = {
	'ftw-4.6b': { name: 'rig.better', note: 'rig.betterNote' },
	'yue2-3b': { name: 'rig.faster', note: 'rig.fasterNote' }
};

/** A model's plain name ("Better", "Faster"); null for a model this version doesn't know. */
export function plainModelName(model: string): string | null {
	if (!Object.hasOwn(PLAIN_MODELS, model)) return null;
	return translate(locale(), PLAIN_MODELS[model as ModelFamily].name);
}

/** What choosing the model means, in a few plain words. */
export function plainModelNote(model: ModelFamily): string {
	return translate(locale(), PLAIN_MODELS[model].note);
}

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
