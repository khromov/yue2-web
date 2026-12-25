// A key in words, each language's own way: "F♯ minor", "f♯-moll", "фа-дієз мінор".

import { locale } from '../../../i18n/i18n.svelte';
import type { Locale } from '../../../i18n/locales';
import { prettyChord } from '../../theory/chords';
import type { Key } from '../../theory/keys';

const SYLLABLES: Record<string, string> = {
	C: 'до',
	D: 'ре',
	E: 'мі',
	F: 'фа',
	G: 'соль',
	A: 'ля',
	B: 'сі'
};
const SIGNS: Record<string, string> = { '': '', '#': '-дієз', b: '-бемоль' };

export function keyText({ tonic, mode }: Key, loc: Locale = locale()): string {
	const minor = mode === 'minor';
	const name = prettyChord(tonic);
	if (loc === 'uk')
		return `${SYLLABLES[tonic[0]]}${SIGNS[tonic.slice(1)] ?? ''} ${minor ? 'мінор' : 'мажор'}`;
	if (loc === 'sv') return minor ? `${name[0].toLowerCase()}${name.slice(1)}-moll` : `${name}-dur`;
	return `${name} ${minor ? 'minor' : 'major'}`;
}
