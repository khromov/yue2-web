// Ukrainian from letters to sounds. It is written nearly as it is said; what isn't is how neighbours
// change each other: a voiced consonant wakes the one before it (просьба: прозьба), a soft one
// softens it (пісня: пісьня), and some melt into one (сміється: сміецьа). The rules are those of any
// school grammar, put down by us. In the International Phonetic Alphabet, by the signs the voice has.

import type { ReadSound } from './types';

export interface Letter {
	/** In lower case; an apostrophe is one too. */
	c: string;
	/** It is a vowel, and the word's stress is on it. */
	stressed: boolean;
	/** Where its word is written. */
	at: number;
}

interface Consonant {
	vowel: false;
	base: string;
	soft: boolean;
	long: boolean;
	at: number;
}
interface Vowel {
	vowel: true;
	base: string;
	stressed: boolean;
	at: number;
}
type Sound = Consonant | Vowel;

const VOWELS: Record<string, string> = {
	а: 'ɑ',
	е: 'ɛ',
	и: 'ɪ',
	і: 'i',
	о: 'ɔ',
	у: 'u',
	// two sounds at a word's start and after a vowel; after a consonant they soften it
	я: 'ɑ',
	є: 'ɛ',
	ї: 'i',
	ю: 'u',
	// what Russian has besides
	ы: 'ɪ',
	э: 'ɛ',
	ё: 'ɔ'
};
export const isVowelLetter = (c: string): boolean => Object.hasOwn(VOWELS, c);

const CONSONANTS: Record<string, string> = {
	б: 'b',
	в: 'ʋ',
	г: 'ɦ',
	ґ: 'ɡ',
	д: 'd',
	ж: 'ʒ',
	з: 'z',
	й: 'j',
	к: 'k',
	л: 'l',
	м: 'm',
	н: 'n',
	п: 'p',
	р: 'r',
	с: 's',
	т: 't',
	ф: 'f',
	х: 'x',
	ц: 't͡s',
	ч: 't͡ʃ',
	ш: 'ʃ'
};

/** Voiceless ones and what they are beside a voiced one. */
const VOICED: Record<string, string> = {
	p: 'b',
	t: 'd',
	k: 'ɡ',
	s: 'z',
	ʃ: 'ʒ',
	x: 'ɦ',
	t͡s: 'd͡z',
	t͡ʃ: 'd͡ʒ'
};
const set = (signs: string) => new Set(signs.split(' '));
const WAKING = new Set(Object.values(VOICED));
const VOICELESS = new Set([...Object.keys(VOICED), 'f']);

const HISSING = set('s z t͡s d͡z');
const HUSHING = set('ʃ ʒ t͡ʃ d͡ʒ');
const TEETH = set('t d n s z t͡s d͡z');
const LIPS = set('p b m ʋ f');

/** What a sound becomes before a hushing one (з жалем), and before a soft hissing one (дошці). */
const HUSHED: Record<string, string> = { s: 'ʃ', z: 'ʒ', t: 't͡ʃ', d: 'd͡ʒ' };
const HISSED: Record<string, string> = { ʃ: 's', ʒ: 'z', t͡ʃ: 't͡s', d͡ʒ: 'd͡z' };
const MELTED: Record<string, string> = { t: 't͡s', d: 'd͡z' };

/** A prefix that ends in д: what follows is a sound of its own (над-звичайний, but дзвін). */
const PREFIX = /^(?!піджак)(?:від|під|над|перед)(?=[зжц])/;
/** The few words where г is said as х. */
const BREATHED = /(?:ле|во|[нкд]і|дьо)г(?=[ктш])/g;
const NOT_BREATHED = /^(?:лег(?:ти|тися|тись))$/;

/**
 * The sounds of a word, or of one and what leans on it (з тобою, в небі): `letters` of both, each
 * with its own place.
 */
export function soundsOf(letters: readonly Letter[]): ReadSound[] {
	const list = join(assimilate(apart(spoken(letters))));
	return list.map((s, i) =>
		s.vowel
			? { sign: s.base, stress: s.stressed ? 1 : 0, vowel: true, at: s.at }
			: { sign: signOf(s, list[i - 1], list[i + 1]), stress: 0, vowel: false, at: s.at }
	);
}

/** Without the letters that are only written: шіс(т)надцять, студен(т)ський, аген(т)ство. */
function spoken(letters: readonly Letter[]): Letter[] {
	const word = letters.map((l) => l.c).join('');
	const breathed = new Set<number>();
	if (!NOT_BREATHED.test(word))
		for (const m of word.matchAll(BREATHED)) breathed.add(m.index + m[0].length - 1);
	return letters
		.map((l, i) => (breathed.has(i) ? { ...l, c: 'х' } : l))
		.filter(({ c }, i) => {
			if (c !== 'т') return true;
			const [before, after] = [word[i - 1], word.slice(i + 1)];
			const silent =
				(before === 'с' && /^[сднц]/.test(after)) || (before === 'н' && /^с(?:т|ьк)/.test(after));
			return !silent;
		});
}

/** Each letter for itself, soft where the next one says so. */
function apart(letters: readonly Letter[]): Sound[] {
	const out: Sound[] = [];
	const word = letters.map((l) => l.c).join('');
	const prefix = PREFIX.exec(word)?.[0].length ?? 0;
	const add = (base: string, at: number) =>
		out.push({ vowel: false, base, soft: false, long: false, at });
	const soften = () => {
		const last = out[out.length - 1];
		if (last && !last.vowel && last.base !== 'j') last.soft = true;
	};
	for (let i = 0; i < letters.length; i++) {
		const { c, stressed, at } = letters[i];
		const before = letters[i - 1]?.at === at ? letters[i - 1].c : '';
		if (isVowelLetter(c)) {
			const after = before !== 'й' && Object.hasOwn(CONSONANTS, before);
			if (/[яєюё]/.test(c) ? !after && before !== 'щ' : c === 'ї') add('j', at);
			else if (/[яєюёі]/.test(c) && (after || before === 'щ')) soften();
			out.push({ vowel: true, base: VOWELS[c], stressed, at });
		} else if (c === 'ь') soften();
		else if (c === 'щ') {
			add('ʃ', at);
			add('t͡ʃ', at);
		} else if (c === 'д' && i + 1 !== prefix && /[зж]/.test(letters[i + 1]?.c ?? '')) {
			add(letters[++i].c === 'з' ? 'd͡z' : 'd͡ʒ', at);
			// for what follows it is the consonant before
			continue;
		} else if (c === 'ў') add('w', at);
		else if (Object.hasOwn(CONSONANTS, c)) add(CONSONANTS[c], at);
	}
	// "дцять" is one sound, where no prefix ends in it
	if (prefix === 0 || word[prefix] !== 'ц')
		for (let i = 1; i < out.length; i++)
			if (out[i].base === 't͡s' && out[i - 1].base === 'd') out[i - 1].base = 't';
	return out;
}

/** Every consonant after the one that follows it, from the end on: each takes from the next. */
function assimilate(list: Sound[]): Sound[] {
	for (let i = list.length - 2; i >= 0; i--) {
		const [a, b] = [list[i], list[i + 1]];
		if (a.vowel || b.vowel) continue;
		// "з" at the beginning is as voiced as what it stands before; elsewhere it stays: розказати
		if (i === 0 && a.base === 'z' && VOICELESS.has(b.base)) a.base = 's';
		if (WAKING.has(b.base)) a.base = VOICED[a.base] ?? a.base;

		if (HUSHING.has(b.base)) a.base = HUSHED[a.base] ?? a.base;
		else if (HISSING.has(b.base)) {
			a.base = MELTED[a.base] ?? a.base;
			if (b.soft && (b.base === 's' || b.base === 't͡s')) a.base = HISSED[a.base] ?? a.base;
		}

		const softens = HISSING.has(a.base)
			? TEETH.has(b.base) || LIPS.has(b.base) || b.base === 'l'
			: HUSHING.has(a.base)
				? HUSHING.has(b.base)
				: TEETH.has(a.base) && TEETH.has(b.base);
		if (b.soft && softens) a.soft = true;
	}
	return list;
}

/** Two of the same in a word are one that lasts (життя), and so are т and с (сміється). */
function join(list: Sound[]): Sound[] {
	const out: Sound[] = [];
	for (const [i, s] of list.entries()) {
		const last = out[out.length - 1];
		const next = list[i + 1];
		const one =
			last &&
			!last.vowel &&
			!s.vowel &&
			last.at === s.at &&
			!/[ʋj]/.test(s.base) &&
			(last.base === s.base || (last.base === 't͡s' && s.base === 's' && list[i - 1] === last));
		if (!one) {
			out.push(s);
			continue;
		}
		last.soft = s.soft;
		// before к and т there is no time for it: братський, багатство
		const among = !out[out.length - 2]?.vowel && out.length > 1;
		last.long = !among && !(next && /^[kt]$/.test(next.base));
	}
	return out;
}

function signOf({ base, soft, long }: Consonant, before?: Sound, after?: Sound): string {
	if (base === 'j' || base === 'w') return base;
	if (base !== 'ʋ') return base + (soft ? 'ʲ' : '') + (long ? 'ː' : '');
	// в: round before о and у, and no consonant at all where no vowel comes after it
	if (after?.vowel) return /[ɔu]/.test(after.base) && !soft ? 'w' : soft ? 'ʋʲ' : 'ʋ';
	if (after?.base === 'j') return 'ʋ';
	if (before?.vowel) return 'u̯';
	return !before && after && VOICELESS.has(after.base) ? 'ʍ' : 'w';
}
