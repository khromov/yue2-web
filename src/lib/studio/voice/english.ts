// English for a voice: from letters to sounds. Words are looked up in a pronouncing dictionary that
// is handed in (CMUdict); small words have their light forms, and what is in no dictionary is
// guessed by rule. The sounds are written in the International Phonetic Alphabet, as the network
// was taught them. All of it is this project's own.

import { countWord } from '../lyrics/syllables';

/** Words to their sounds: "nearly" to "n ˈɪɹ l i". The mark before a vowel is its stress. */
export type Dictionary = ReadonlyMap<string, string>;

export interface EnglishSound {
	/** A sound, a mark (, . ? ! ; : — …), or SPACE between two words. */
	sign: string;
	stress: 0 | 1 | 2;
	vowel: boolean;
	/** Where its word is written in the text; -1 for a mark and a space. */
	at: number;
}

/** Between two words that no mark parts. */
export const SPACE = ' ';

/** A word and its sounds in each row of the file, with a tab between them. */
export function readDictionary(file: string): Dictionary {
	const words = new Map<string, string>();
	for (const row of file.split('\n')) {
		const tab = row.indexOf('\t');
		if (tab > 0) words.set(row.slice(0, tab), row.slice(tab + 1).trim());
	}
	return words;
}

// ------------------------------------------------------------------------------------ numbers

const SMALL =
	'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
		' '
	);
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALES = ['', 'thousand', 'million', 'billion'];

function belowHundred(n: number): string[] {
	if (n < 20) return n ? [SMALL[n]] : [];
	return [TENS[Math.floor(n / 10) - 2], ...(n % 10 ? [SMALL[n % 10]] : [])];
}

/** The last two digits of a year or of 808: a zero before the last is an "oh". */
const lastTwo = (n: number) => (n > 0 && n < 10 ? ['oh', SMALL[n]] : belowHundred(n));

/** A whole number as it is counted in lyrics/numbers.ts: 1989 is a year, 808 an "eight oh eight". */
export function sayNumber(digits: string): string[] {
	const n = Number(digits);
	if ((digits.length > 1 && digits[0] === '0') || digits.length > 12)
		return [...digits].map((d) => (d === '0' ? 'oh' : SMALL[Number(d)]));
	if (n === 0) return [SMALL[0]];
	if (n > 100 && n < 1000 && n % 100 && n % 100 < 10)
		return [...belowHundred(Math.floor(n / 100)), ...lastTwo(n % 100)];
	if ((n >= 1010 && n < 2000) || (n >= 2010 && n < 2100))
		return [...belowHundred(Math.floor(n / 100)), ...(n % 100 ? lastTwo(n % 100) : ['hundred'])];
	const out: string[] = [];
	for (let scale = SCALES.length - 1; scale >= 0; scale--) {
		const group = Math.floor(n / 1000 ** scale) % 1000;
		if (!group) continue;
		if (group >= 100) out.push(SMALL[Math.floor(group / 100)], 'hundred');
		out.push(...belowHundred(group % 100));
		if (scale) out.push(SCALES[scale]);
	}
	return out;
}

const ORDINALS: Record<string, string> = {
	one: 'first',
	two: 'second',
	three: 'third',
	five: 'fifth',
	eight: 'eighth',
	nine: 'ninth',
	twelve: 'twelfth'
};
const ordinal = (word: string) =>
	ORDINALS[word] ?? (word.endsWith('y') ? `${word.slice(0, -1)}ieth` : `${word}th`);
const plural = (word: string) =>
	word.endsWith('y') ? `${word.slice(0, -1)}ies` : word.endsWith('x') ? `${word}es` : `${word}s`;
const UNITS: Record<string, string> = { ft: 'foot', oz: 'ounce', lb: 'pound', hr: 'hour' };

const SIGNS: Record<string, string> = {
	'&': 'and',
	'+': 'plus',
	'%': 'percent',
	$: 'dollars',
	'€': 'euros',
	'£': 'pounds',
	'#': 'number',
	'@': 'at',
	'°': 'degrees'
};

/** "1,000", "5:30", "3.5", and what is written onto it: "80s", "21st", "3am". */
function sayFigures(text: string, ending: string): string[] {
	const parts = text.replace(/,(?=\d{3}(?:\D|$))/g, '').split(/([.,:])/);
	const out = sayNumber(parts[0]);
	for (let i = 1; i < parts.length; i += 2) {
		if (parts[i] === ':') out.push(...(/^0+$/.test(parts[i + 1]) ? [] : lastTwo(+parts[i + 1])));
		else out.push('point', ...[...parts[i + 1]].map((d) => SMALL[Number(d)]));
	}
	const last = out.length - 1;
	if (/^(?:st|nd|rd|th)$/.test(ending)) out[last] = ordinal(out[last]);
	else if (ending === 's') out[last] = plural(out[last]);
	else if (UNITS[ending]) out.push(UNITS[ending]);
	// "3am", "100k": the letters by their names
	else out.push(...[...ending].map((c) => c.toUpperCase()));
	return out;
}

// ------------------------------------------------------------------------------------ words

/** What the letters are called, for capitals that are spelled out. */
const LETTERS: Record<string, string> = {
	A: 'ˈeɪ',
	B: 'b ˈiː',
	C: 's ˈiː',
	D: 'd ˈiː',
	E: 'ˈiː',
	F: 'ˈɛ f',
	G: 'dʒ ˈiː',
	H: 'ˈeɪ tʃ',
	I: 'ˈaɪ',
	J: 'dʒ ˈeɪ',
	K: 'k ˈeɪ',
	L: 'ˈɛ l',
	M: 'ˈɛ m',
	N: 'ˈɛ n',
	O: 'ˈoʊ',
	P: 'p ˈiː',
	Q: 'k j ˈuː',
	R: 'ˈɑːɹ',
	S: 'ˈɛ s',
	T: 't ˈiː',
	U: 'j ˈuː',
	V: 'v ˈiː',
	W: 'd ˈʌ b ə l j uː',
	X: 'ˈɛ k s',
	Y: 'w ˈaɪ',
	Z: 'z ˈiː'
};

/**
 * Small words as they are said within a line, where the dictionary has them as they are said alone,
 * and what a lyric is full of and a dictionary isn't.
 */
const LIGHT: Record<string, string> = {
	the: 'ð ə',
	a: 'ə',
	an: 'ə n',
	and: 'ə n d',
	of: 'ə v',
	to: 't ə',
	in: 'ɪ n',
	on: 'ɑː n',
	at: 'æ t',
	for: 'f ɚ',
	from: 'f ɹ ʌ m',
	with: 'w ɪ ð',
	as: 'æ z',
	but: 'b ʌ t',
	so: 's oʊ',
	i: 'aɪ',
	"i'm": 'aɪ m',
	you: 'j uː',
	we: 'w iː',
	he: 'h iː',
	she: 'ʃ iː',
	me: 'm iː',
	my: 'm aɪ',
	your: 'j ʊɹ',
	our: 'aʊ ɚ',
	their: 'ð ɛɹ',
	it: 'ɪ t',
	"it's": 'ɪ t s',
	this: 'ð ɪ s',
	that: 'ð æ t',
	be: 'b iː',
	is: 'ɪ z',
	are: 'ɑːɹ',
	was: 'w ʌ z',
	has: 'h æ z',
	have: 'h æ v',
	had: 'h æ d',
	will: 'w ɪ l',
	can: 'k æ n',
	"'cause": 'k ʌ z',
	cuz: 'k ʌ z',
	woah: 'w ˈoʊ',
	whoa: 'w ˈoʊ',
	aah: 'ˈɑː',
	mm: 'm ˈʌ m',
	hm: 'h ˈʌ m',
	sh: 'ʃ ˈʌ ʃ',
	kyiv: 'k ˈiː v'
};

/** Written the same and said in two ways: as a song means it, unless its neighbours say otherwise. */
const TWO_WAYS: Record<string, (before: string, after: string) => string> = {
	live: (before, after) =>
		/^(?:go|goes|going|gone|it's|we're|coming|on)$/.test(before) ||
		/^(?:music|show|band)$/.test(after)
			? 'l ˈaɪ v'
			: 'l ˈɪ v',
	lives: (before) =>
		/^(?:our|their|your|these|those|other|nine|past|all|of|two|many)$/.test(before)
			? 'l ˈaɪ v z'
			: 'l ˈɪ v z',
	read: (before) =>
		/^(?:to|you|i'll|you'll|we'll|can|can't|don't|gonna|let|please|)$/.test(before)
			? 'ɹ ˈiː d'
			: 'ɹ ˈɛ d',
	tears: (_, after) =>
		/^(?:me|you|us|it|my|your|at|through|the)$/.test(after) ? 't ˈɛɹ z' : 't ˈɪɹ z',
	tear: (before) =>
		/^(?:a|one|another|every|single|last|this|no|the)$/.test(before) ? 't ˈɪɹ' : 't ˈɛɹ',
	wind: (_, after) => (/^(?:up|down|it|me|your)$/.test(after) ? 'w ˈaɪ n d' : 'w ˈɪ n d'),
	close: (_, after) =>
		/^(?:your|my|the|our|his|her|this|that|it|them|every)$/.test(after) ? 'k l ˈoʊ z' : 'k l ˈoʊ s',
	lead: () => 'l ˈiː d',
	use: (before) => (/^(?:no|the|any|of|what's|much)$/.test(before) ? 'j ˈuː s' : 'j ˈuː z'),
	bass: () => 'b ˈeɪ s',
	wound: (before) =>
		/^(?:i|we|you|he|she|they|it|is|all)$/.test(before) ? 'w ˈaʊ n d' : 'w ˈuː n d'
};

/** Letters to sounds for a word in no dictionary: the first that fits, so the longest come first. */
const RULES: [string, string][] = (
	'eigh=eɪ tion=ʃ,ə,n ough=oʊ tch=tʃ sch=s,k igh=aɪ ' +
	'ch=tʃ sh=ʃ th=θ ph=f wh=w ck=k ng=ŋ qu=k,w kh=k zh=ʒ gh=ɡ ' +
	'ee=iː ea=iː oo=uː oa=oʊ ou=aʊ ow=oʊ ai=eɪ ay=eɪ ey=iː oi=ɔɪ oy=ɔɪ au=ɔː aw=ɔː ew=uː ie=iː yi=iː ' +
	'ar=ɑːɹ or=ɔːɹ er=ɚ ir=ɜː,ɹ ur=ɜː,ɹ ' +
	'bb=b cc=k dd=d ff=f gg=ɡ ll=l mm=m nn=n pp=p rr=ɹ ss=s tt=t zz=z ' +
	'a=æ b=b c=k d=d e=ɛ f=f g=ɡ h=h i=ɪ j=dʒ k=k l=l m=m n=n o=oʊ p=p q=k r=ɹ s=s t=t u=ʌ v=v w=w ' +
	'x=k,s y=i z=z'
)
	.split(' ')
	.map((rule) => rule.split('=') as [string, string]);

const VOWEL = /^(?:[əɐɚᵻɪiɛæʌɑɔʊuɜeao]|n̩)/u;
export const isVowel = (sign: string): boolean => VOWEL.test(sign);

const plainLetters = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '');

function guess(word: string): string[] {
	let rest = plainLetters(word.replace(/é/g, 'ay')).replace(/[^a-z]/g, '');
	// an e at the end is silent and makes the vowel before it long: "Clove", "Zane"
	if (rest.length > 3 && /[^aeiou]e$/.test(rest))
		rest = rest
			.slice(0, -1)
			.replace(/a([^aeiou])$/, 'ay$1')
			.replace(/i([^aeiou])$/, 'igh$1')
			.replace(/u([^aeiou])$/, 'oo$1');
	const out: string[] = [];
	while (rest) {
		const rule = RULES.find(([letters]) => rest.startsWith(letters));
		if (rule) out.push(...rule[1].split(','));
		rest = rest.slice(rule?.[0].length ?? 1);
	}
	const first = out.findIndex(isVowel);
	if (first >= 0) out[first] = `ˈ${out[first]}`;
	return out;
}

function sayWord(word: string, before: string, after: string, words: Dictionary): string[] {
	const known = (w: string): string | undefined =>
		(Object.hasOwn(TWO_WAYS, w) && TWO_WAYS[w](before, after)) ||
		(Object.hasOwn(LIGHT, w) ? LIGHT[w] : words.get(w));
	const plain = plainLetters(word);
	const bare = plain.replace(/^'+|'+$/g, '');
	// "looove" and "sooo" are held, not other words
	const held = bare.replace(/(.)\1{2,}/g, '$1$1');
	for (const w of [plain, bare, held, bare.replace(/(.)\1+/g, '$1')]) {
		const sounds = w && known(w);
		if (sounds) return sounds.split(' ');
	}
	const joined = bare.replace(/'/g, '');
	const stem = words.get(joined.slice(0, -1))?.split(' ');
	// "runnin'"
	if (joined.endsWith('in')) {
		const whole = words.get(`${joined}g`)?.split(' ');
		if (whole) return [...whole.slice(0, -1), 'n'];
	}
	// "Zara's", "Rose's", "Mike's"; "that'd"
	if (stem && joined.endsWith('s')) {
		const last = stem[stem.length - 1];
		if (/^(?:s|z|ʃ|ʒ|tʃ|dʒ)$/.test(last)) return [...stem, 'ɪ', 'z'];
		return [...stem, /^[ptkfθ]$/.test(last) ? 's' : 'z'];
	}
	if (stem && joined.endsWith('d')) return [...stem, 'd'];
	return guess(word.normalize('NFC'));
}

// ------------------------------------------------------------------------------------ a line

interface Piece {
	at: number;
	/** What is said for it: words, in capitals where a letter's name is meant. */
	words?: string[];
	mark?: string;
}

const TOKEN =
	/(\d+(?:[.,:]\d+)*)(\p{L}*)|'?[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*'?|[&+%$€£#@°]|\.{2,}|[,.!?;:…—–]|\s-\s/gu;

function piecesOf(text: string): Piece[] {
	const even = text.replace(/[’ʼ‘`´′]/g, "'");
	const letters = even.replace(/[^\p{L}]/gu, '');
	const shouting = letters.length > 4 && letters === letters.toUpperCase();
	const out: Piece[] = [];
	/** "$20" is read twenty dollars. */
	let money: string | null = null;
	for (const m of even.matchAll(TOKEN)) {
		const [token, figures, ending] = m;
		const at = m.index;
		if (figures) {
			out.push({
				at,
				words: [...sayFigures(figures, ending.toLowerCase()), ...(money ? [money] : [])]
			});
			money = null;
		} else if (SIGNS[token]) {
			if (/[$€£]/.test(token) && /\d/.test(even[at + 1] ?? '')) money = SIGNS[token];
			else out.push({ at, words: [SIGNS[token]] });
		} else if (/\p{L}/u.test(token)) {
			const spelled =
				/^[A-Z]{2,4}$/.test(token) && countWord(token, 'en', shouting) >= token.length;
			out.push({ at, words: spelled ? [...token] : [token.toLowerCase()] });
		} else {
			const mark = /^\.{2,}$/.test(token) ? '…' : /[–-]/.test(token) ? '—' : token;
			// "?!" and ". . ." are one rest
			if (out.length && !out.at(-1)!.mark) out.push({ at, mark });
		}
	}
	// without a full stop the last word breaks off
	if (/[,;:—]/.test(out.at(-1)?.mark ?? '')) out.pop();
	if (out.length && !out.at(-1)!.mark) out.push({ at: text.length, mark: '.' });
	return out;
}

/** A line's sounds, with the spaces and the marks between its words; none if there is no word in it. */
export function readEnglish(text: string, dictionary: Dictionary): EnglishSound[] {
	const pieces = piecesOf(text);
	const all = pieces.flatMap((p) => p.words ?? ['']);
	const out: EnglishSound[] = [];
	let n = 0;
	for (const p of pieces) {
		if (p.mark) {
			n++;
			if (out.length && out.at(-1)!.at >= 0)
				out.push({ sign: p.mark, stress: 0, vowel: false, at: -1 });
			continue;
		}
		for (const word of p.words!) {
			const said =
				LETTERS[word]?.split(' ') ?? sayWord(word, all[n - 1] ?? '', all[n + 1] ?? '', dictionary);
			n++;
			if (!said.length) continue;
			if (out.length && out.at(-1)!.at >= 0)
				out.push({ sign: SPACE, stress: 0, vowel: false, at: -1 });
			for (const s of said) {
				const stress = s[0] === 'ˈ' ? 1 : s[0] === 'ˌ' ? 2 : 0;
				const sign = stress ? s.slice(1) : s;
				out.push({ sign, stress, vowel: isVowel(sign), at: p.at });
			}
		}
	}
	return out.some((s) => s.at >= 0) ? out : [];
}
