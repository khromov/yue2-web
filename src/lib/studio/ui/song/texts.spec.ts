import { expect, it } from 'vitest';
import { progressionTexts } from '../../i18n/song-progressions';
import { MOODS, PROGRESSIONS } from '../../theory/progressions';

it('has a name for every progression and mood, and none too many', () => {
	const names = Object.keys(progressionTexts.dictionaries.en);
	const wanted = [...MOODS.map((m) => `mood.${m}`), ...PROGRESSIONS.map((p) => `name.${p.id}`)];
	expect(names.sort()).toEqual(wanted.sort());
});

it('calls them in English as the library does', () => {
	for (const p of PROGRESSIONS)
		expect(progressionTexts.dictionaries.en[`name.${p.id}`]).toBe(p.name);
});
