import { afterEach, expect, it } from 'vitest';
import { setLocale } from '../../i18n/i18n.svelte';
import { problemsOf } from '../i18n/check';
import { EDIT_LABELS } from './editing';
import { ERROR_CODES, studioError } from './errors';
import { REFUSALS } from './orders';
import { errorText, labelText, refusalText, stateTexts, stepText, wayText } from './texts';

afterEach(() => setLocale('auto'));

it('is whole in every language', () => expect(problemsOf(stateTexts)).toEqual([]));

it.each(['en', 'sv', 'uk'] as const)('has words for every code in %s', (locale) => {
	setLocale(locale);
	const texts = [
		...EDIT_LABELS.map(labelText),
		...ERROR_CODES.map((code) => errorText({ code })),
		...ERROR_CODES.flatMap((code) => studioError(code).ways.map(wayText)),
		...REFUSALS.map(refusalText),
		stepText({ id: 'write', doing: 'work' }),
		stepText({ id: 'write', doing: 'download' }),
		stepText({ id: 'fetch', doing: 'work' }),
		stepText({ id: 'fetch', doing: 'reconnect' }),
		stepText({ id: 'fetch', doing: 'busy' })
	];
	// a code that has none would come out as undefined or as itself
	expect(texts.filter((t) => !t || /^[a-z]+(\.|-)[a-z]/.test(t))).toEqual([]);
});

it('shows a label that is a tab’s own as it is', () =>
	expect(labelText('Something')).toBe('Something'));
