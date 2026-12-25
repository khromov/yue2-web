// Which of the three languages a line is written in. Ukrainian shows by its script; English and
// Swedish by the small words, the letters å ä ö and spellings the other one doesn't have.

export const LANGS = ['en', 'sv', 'uk'] as const;
export type Lang = (typeof LANGS)[number];

const words = (text: string) => new Set(text.split(/\s+/));

/** Small words that are not words of the other language (so no "i", "man", "under", "till", "for"). */
const ENGLISH_WORDS = words(
	`the and you i'm of to is it my we be this that with your what on are not no one all me she he
	they them their there here when where who why how can't don't won't never ever every just like
	love know want go going gone come came down up out into from over through again away back only
	our his was were been will would could should have had do does did as or if but so oh yeah
	baby day night time life heart feel take make made see say said tell let's keep these those
	some more than then now still while light little long world home hold run way eyes hand it's
	i've i'll you're she's he's we're they're gonna wanna gotta ain't another nothing something`
);
const SWEDISH_WORDS = words(
	`och jag det är att en ett som på du vi inte med för din ditt dina min mitt mina mig dig sig när
	från kan vill har hade var nu så av den de om han hon oss vår vårt våra ni er ut upp ner bara
	alla allt aldrig alltid också här där hem hemma natt dag dagen natten liv livet kärlek hjärta
	kommer kom går gick ser säger sa vet vad vem hur eller utan mot genom efter igen än ännu någon
	något inget ingen mer mest lite dom sin sitt sina ska skulle blir blev bli varje över
	bakom mellan tills nej ja hej tiden står ligger sjunger dansa finns fanns gör göra ville mamma
	pappa`
);

/**
 * More English that turns up in Swedish songs and that Swedish spelling would give a syllable too
 * many ("sunshine" is not sun-shi-ne). None is a Swedish word. Only for counting: they don't tell a
 * line's language.
 */
const ENGLISH_GUESTS = words(
	`alone anytime apologize asked babe became become believe beneath beside blame blue breath breathe
	breeze bridge broke built burned buy bye called care cause chance change cheese choose close
	coast coat coin concrete cried crime crossed cute dance danced dead dear death desire die died
	dope dressed drive dude ear ease easy eat else engine escape everybody everyday everyone
	everything face fade false fame fate fear fence field five flame friend future gate gave gimme
	give globe goes goodbye grace groove guitar hate head hear heard heartache heartbeat heartbreak
	hide hope house huge ice inside joke june kissed learn learned leave leaves lied lies lived locked
	lonely lonesome looked lose mean meant mile mine missed move name nine noise none note once outside
	page pale passed peace people phone piece played please pleasure pride promise prove pulled
	pushed quite race raise reach ready reason rhythm ride rise rolled safe sale save scene score
	seat shake shame share shine shoe shoes shore side silence skies slave sleeve slide smile smoke
	somebody someday someone sometime sometimes space spoke spread stayed steady stole stone stopped
	strange sunrise sunshine sure surprise talked taste teach tears tease throat throne tide tie
	tied tired treat tried true tune turned underneath universe used voice year`
);

const CYRILLIC = /[\u0400-\u04FF]/g;
const LATIN = /[a-zà-öø-ÿ]/g;

/** Above 0 speaks for Swedish, below 0 for English; near 0 it says nothing. */
function swedishness(line: string): number {
	let score = 0;
	for (const w of line
		.toLowerCase()
		.replaceAll('’', "'")
		.match(/[a-zà-öø-ÿ']+/g) ?? []) {
		if (SWEDISH_WORDS.has(w)) score += 2;
		if (ENGLISH_WORDS.has(w)) score -= 2;
		if (/[åäö]/.test(w)) score += 3;
		else if (
			/(?:sj|tj|kj|gj|fj|bj|ligt|igt|iskt|orna|arna|erna|ande)$|^(?:sj|skj|stj|tj|kj|fj|hj|bj|gj|lj)/.test(
				w
			)
		)
			score += 1.5;
		else if (/th|wh|w|ough|igh|oo|ee|ea|ou|sh|ing$|ly$|'(?:s|ll|ve|re|t|d|m)$/.test(w)) score -= 1;
	}
	return score;
}

/** Whether a word is plainly an English one: they keep their English count in a Swedish line. */
export function isEnglishWord(w: string): boolean {
	if (SWEDISH_WORDS.has(w) || /[åäö]/.test(w)) return false;
	// Swedish spells without w, and has no 's, 'll, 've or n't
	if (/w|'(?:s|ll|ve)$|n't$/.test(w)) return true;
	const known = (x: string) => ENGLISH_WORDS.has(x) || ENGLISH_GUESTS.has(x);
	return known(w) || (/^.{4,}s$|ed$/.test(w) && known(w.slice(0, -1)));
}

/** The line's language, or null when nothing in it tells ("La la la", "808"). */
export function tellLanguage(line: string): Lang | null {
	const text = line.toLowerCase();
	const cyrillic = text.match(CYRILLIC)?.length ?? 0;
	const latin = text.match(LATIN)?.length ?? 0;
	if (cyrillic > latin) return 'uk';
	const score = swedishness(line);
	return Math.abs(score) < 1 ? null : score > 0 ? 'sv' : 'en';
}

/** The language of a line on its own; `fallback` when it doesn't tell. */
export function detectLanguage(line: string, fallback: Lang = 'en'): Lang {
	return tellLanguage(line) ?? fallback;
}

/**
 * The language of every line of a lyric. Lines that say little themselves follow the song: a
 * Swedish song's "Oh, la la" is Swedish, and one English chorus line in it is still English.
 */
export function detectLanguages(lines: readonly string[], fallback: Lang = 'en'): Lang[] {
	const latin = lines.reduce((sum, l) => sum + (tellLanguage(l) === 'uk' ? 0 : swedishness(l)), 0);
	const cyrillic = lines.filter((l) => tellLanguage(l) === 'uk').length;
	const song: Lang =
		cyrillic * 2 > lines.filter((l) => l.trim()).length
			? 'uk'
			: Math.abs(latin) < 1
				? cyrillic
					? 'uk'
					: fallback
				: latin > 0
					? 'sv'
					: 'en';
	return lines.map((l) => {
		const own = tellLanguage(l);
		if (own === null) return song;
		if (own === 'uk' || song === 'uk') return own;
		// Between the two Latin ones a lone word is no proof against the rest of the song
		return own !== song && Math.abs(swedishness(l)) < 3 ? song : own;
	});
}
