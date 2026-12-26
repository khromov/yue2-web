// How many syllables a lyric is sung with, word by word, in English, Swedish and Ukrainian. Other
// languages in Latin letters are counted by the English rules, which is a guess.
//
// Checked against pronouncing dictionaries, on words the rules were not written with. Words of the
// lyrics in ui/inspiration-songs.json: English 99.3 % right (CMUdict), Swedish all of 1290 (NST).
// Any word of the dictionaries: 97.9 % and 99.1 %. A dictionary can't check Ukrainian better than
// its spelling does.

import { englishWord } from './english';
import { detectLanguage, isEnglishWord, type Lang } from './language';
import { numberSyllables, symbolSyllables } from './numbers';
import { swedishWord } from './swedish';
import { ukrainianWord } from './ukrainian';

export { LANGS, detectLanguage, detectLanguages, type Lang } from './language';

export interface SungWord {
	/** As written, without the punctuation around it. */
	text: string;
	/** Where it is in the line: line.slice(start, end) === text. */
	start: number;
	end: number;
	/** 0 for a word without a vowel (Ukrainian "в") and for signs nobody sings. */
	syllables: number;
	/** In (round brackets): a second voice, or not sung at all. */
	aside: boolean;
}

export interface SungLine {
	lang: Lang;
	/** Syllables outside brackets. */
	sung: number;
	/** Syllables in (round brackets), counted apart: they may be sung, often over the line. */
	aside: number;
	words: SungWord[];
}

/** Capitals read letter by letter. */
const SPELLED_OUT = new Map(
	Object.entries({
		2: 'LA US AM IQ AC ID UK EP AI EU OJ OD',
		3: 'USA UFO USB FBI CIA ATM VIP RIP CEO DIY ABC SOS AFK IOU EKG IBM MIA'
	}).flatMap(([n, list]) => list.split(' ').map((w) => [w, Number(n)] as const))
);

/** Words as well: in a line all in capitals they are more likely those ("GIVE US LOVE"). */
const ALSO_WORDS = new Set(['LA', 'US', 'AM', 'AI', 'RIP', 'MIA']);

/** Sounds written without a vowel, sung on one beat. */
const HUMMED = /^(?:h*m+|m+h+m+|s+h+|p+s+t+|[bg]r+|t+s+k*|z+)$/;

const APOSTROPHES = /[’ʼ‘´`′]/g;
const isUpper = (s: string) => s === s.toUpperCase() && s !== s.toLowerCase();

/** "looove", "Ооо": a vowel held is still one. */
const unstretch = (w: string) => w.replace(/(\p{L})\1{2,}/gu, '$1');

/** Latin letters with marks as the English rules can read them: é is sounded, ë and ï stand apart. */
function plainLatin(w: string): string {
	return w
		.replace(/é/g, 'ey')
		.replace(/ë/g, '.ey')
		.replace(/ï/g, '.i')
		.normalize('NFD')
		.replace(/\p{M}/gu, '');
}

/** A run of letters and apostrophes. */
function letters(piece: string, lang: Lang, shouting: boolean): number {
	const lower = unstretch(piece.toLowerCase()).replace(/^'+/, '');
	const capitals = piece.length > 1 && isUpper(piece);
	if (/[\u0400-\u04FF]/.test(lower)) return ukrainianWord(lower.replaceAll("'", ''), capitals);
	// Not one of the three, but a sign a syllable is close: Chinese, Japanese, Korean. Of other
	// scripts nothing is known, and nothing is counted
	const signs = lower.match(
		/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
	);
	if (signs) return signs.length;
	if (!/\p{Script=Latin}/u.test(lower)) return 0;
	const spelled = SPELLED_OUT.get(piece);
	if (spelled && !(shouting && ALSO_WORDS.has(piece))) return spelled;
	const bare = lower.replaceAll("'", '');
	if (HUMMED.test(bare)) return /^m+h/.test(bare) ? 2 : 1;
	const english = lang === 'en' || (lang === 'uk' && !/[åäö]/.test(lower)) || isEnglishWord(lower);
	const n = english ? englishWord(plainLatin(lower)) : swedishWord(lower);
	// DJ, TV, NYC: the names of the letters; W is the long one
	if (n === 0 && !lower.includes("'") && bare.length > 1)
		return [...bare].reduce((sum, c) => sum + (c === 'w' ? 3 : 1), 0);
	return n;
}

const PIECE =
	/(\d+(?:[.,:]\d+)*)(?:([a-z]{1,2})(?![a-z])|[:-](\p{Script=Cyrillic}{1,3}|[ae])(?!\p{L}))?|[\p{L}\p{M}']+|[^\s\p{L}\p{M}\p{N}'-]/giu;

/** The spaces that part thousands: "10 000". */
const THIN = ' \\u00a0\\u2009\\u202f';
const PARTED = new RegExp(`(\\d)[${THIN}](?=\\d{3}(?!\\d))`, 'g');

/**
 * Syllables of one word (or of several held together: "la-la-la" is 3). `shouting`: the line is all
 * in capitals, so "US" and "LA" there are words and no abbreviations.
 */
export function countWord(word: string, lang: Lang, shouting = false): number {
	// Composed first (й and ї are letters of their own), then the stress marks off
	const text = word
		.normalize('NFC')
		.replace(/(\p{Script=Cyrillic})[\u0300\u0301]/gu, '$1')
		.replace(APOSTROPHES, "'")
		.replace(/[\u2010\u2011\u00ad]/g, '-')
		.replace(PARTED, '$1');
	let sum = 0;
	for (const m of text.matchAll(PIECE)) {
		const [piece, number, ending, after] = m;
		if (number) sum += numberSyllables(number, (ending ?? after ?? '').toLowerCase(), lang);
		else if (/[\p{L}\p{M}]/u.test(piece)) sum += letters(piece, lang, shouting);
		else sum += symbolSyllables(piece, lang);
	}
	return sum;
}

/** A word and what holds it together; the punctuation at its end is taken off after. */
const BEGINS = "[\\p{L}\\p{M}\\p{N}'’ʼ‘´`′$€£₴#&@+]";
const GOES_ON =
	"(?:[\\p{L}\\p{M}\\p{N}'’ʼ‘´`′\\u2010\\u2011\\u00ad%°$€£₴-]|[.,:](?=\\p{N})|:(?=\\p{L}))*";
const wordPattern = (group: string) =>
	new RegExp(
		`(?:(?<!\\p{N}\\s)[$€£₴]?[1-9]\\d{0,2}(?:[${THIN}]${group})+(?!\\p{N})|${BEGINS})${GOES_ON}`,
		'gu'
	);
/** "10 000" is one word; in English "555 123" is two numbers, and only the zeros are sure. */
const WORD: Record<Lang, RegExp> = {
	en: wordPattern('000'),
	sv: wordPattern('\\d{3}'),
	uk: wordPattern('\\d{3}')
};
/** What "am" after it is the morning: "3 am", "four am". Not "one": "which one am I". */
const HOUR = /^(?:\d{1,2}(?::\d\d)?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/i;
/** "x2", "3x": how often to sing it, not a word. */
const REPEAT = /^(?:[x×х]\d+|\d+[x×х])$/i;

/** A line's text with its [tags] blanked out, every character where it was. */
export function withoutTags(line: string): string {
	return line.replace(/\[[^\]]*(?:\]|$)/g, (tag) => ' '.repeat(tag.length));
}

/**
 * Which rows of a text begin inside a (round bracket) opened on a row before. One that is not closed
 * before the next opens, or before an empty row, ends with its own row.
 */
export function insideBrackets(rows: readonly string[]): boolean[] {
	const inside = rows.map(() => false);
	const texts = rows.map(withoutTags);
	texts.forEach((text, i) => {
		if (!/[(（][^)）]*$/.test(text)) return;
		for (let end = i + 1; texts[end]?.trim(); end++) {
			const bracket = /[()（）]/.exec(texts[end])?.[0];
			if (!bracket) continue;
			if (/[)）]/.test(bracket)) inside.fill(true, i + 1, end + 1);
			return;
		}
	});
	return inside;
}

/**
 * The words of a line and their syllables. `lang` null or absent: the line tells. `inside`: it
 * begins in a bracket opened on a row before (insideBrackets).
 */
export function countLine(line: string, lang?: Lang | null, inside = false): SungLine {
	const text = withoutTags(line);
	const language = lang ?? detectLanguage(text);
	const shouting = isUpper(text) && text.trim().split(/\s+/).length > 1;
	const words: SungWord[] = [];
	let depth = inside ? 1 : 0;
	let at = 0;
	for (const m of text.matchAll(WORD[language])) {
		for (; at < m.index; at++) {
			if (text[at] === '(' || text[at] === '（') depth++;
			if (text[at] === ')' || text[at] === '）') depth = Math.max(0, depth - 1);
		}
		const word = m[0].replace(/[^\p{L}\p{M}\p{N}%°$€£₴]+$/u, (tail) =>
			// runnin', dancin' keep their apostrophe, a closing quote goes
			/^['’]/.test(tail) && /in$/i.test(m[0].slice(0, -tail.length)) ? tail[0] : ''
		);
		if (!word || REPEAT.test(word)) continue;
		const before = words.at(-1);
		const morning =
			/^am$/i.test(word) &&
			before !== undefined &&
			HOUR.test(before.text) &&
			!text.slice(before.end, m.index).trim();
		words.push({
			text: word,
			start: m.index,
			end: m.index + word.length,
			syllables: morning ? 2 : countWord(word, language, shouting),
			aside: depth > 0
		});
	}
	const total = (aside: boolean) =>
		words.reduce((sum, w) => sum + (w.aside === aside ? w.syllables : 0), 0);
	return { lang: language, sung: total(false), aside: total(true), words };
}
