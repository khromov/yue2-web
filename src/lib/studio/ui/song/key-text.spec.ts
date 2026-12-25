import { expect, it } from 'vitest';
import { KEYS, keyOf } from '../../theory/keys';
import { keyText } from './key-text';

it('says a key the way each language does', () => {
	const say = (name: string) => (['en', 'sv', 'uk'] as const).map((l) => keyText(keyOf(name), l));
	expect(say('Am')).toEqual(['A minor', 'a-moll', 'ля мінор']);
	expect(say('Bb')).toEqual(['B♭ major', 'B♭-dur', 'сі-бемоль мажор']);
	expect(say('F#m')).toEqual(['F♯ minor', 'f♯-moll', 'фа-дієз мінор']);
	for (const k of KEYS) expect(keyText(k, 'uk')).toMatch(/^[а-яіє-]+ (мінор|мажор)$/);
});
