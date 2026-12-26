// Digits in a lyric, by the syllables they are read out with. English reads four digits as a year
// ("nineteen eighty-nine") and a zero between two others as "oh" ("eight-oh-eight"); Swedish counts
// hundreds up to 1999 ("nittonhundraåttionio"); Ukrainian reads the whole number.

import type { Lang } from './language';

interface Names {
	/** 0 to 19. */
	small: number[];
	/** 20, 30 ... 90. */
	tens: number[];
	/** 100, 200 ... 900, said in full. */
	hundreds: number[];
	/** What a thousand, a million and a milliard add to their number, by its last digits. */
	scale: ((n: number) => number)[];
	symbols: Record<string, number>;
	/** The mark of a decimal, said. */
	point: number;
}

const ENGLISH: Names = {
	small: [2, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 3, 1, 2, 2, 2, 2, 3, 2, 2],
	tens: [2, 2, 2, 2, 2, 3, 2, 2],
	hundreds: [3, 3, 3, 3, 3, 3, 4, 3, 3],
	scale: [() => 2, () => 2, () => 2],
	symbols: { '&': 1, '+': 1, '%': 2, $: 2, '€': 2, '£': 1, '#': 2, '@': 1, '°': 2, '₴': 3 },
	point: 1
};

const SWEDISH: Names = {
	small: [1, 1, 1, 1, 2, 1, 1, 1, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2],
	tens: [2, 3, 3, 3, 3, 3, 3, 3],
	hundreds: [2, 3, 3, 4, 3, 3, 3, 4, 4],
	scale: [() => 2, (n) => (n === 1 ? 2 : 3), (n) => (n === 1 ? 2 : 3)],
	symbols: { '&': 1, '+': 1, '%': 2, $: 2, '€': 2, '£': 1, '#': 2, '@': 1, '°': 2, '₴': 3 },
	point: 2
};

/** тисяча, дві тисячі, but п'ять тисяч. */
const few = (n: number) => n % 10 >= 1 && n % 10 <= 4 && !(n % 100 >= 11 && n % 100 <= 14);

const UKRAINIAN: Names = {
	small: [1, 2, 1, 1, 3, 1, 1, 1, 2, 2, 2, 4, 3, 3, 4, 3, 3, 3, 4, 4],
	tens: [2, 2, 2, 3, 3, 3, 4, 4],
	hundreds: [1, 2, 2, 4, 2, 2, 2, 3, 3],
	scale: [
		(n) => (few(n) ? 3 : 2),
		(n) => (n % 10 === 1 && n % 100 !== 11 ? 2 : 3),
		(n) => (n % 10 === 1 && n % 100 !== 11 ? 2 : 3)
	],
	symbols: { '&': 1, '+': 1, '%': 3, $: 3, '€': 2, '£': 2, '#': 2, '@': 2, '°': 3, '₴': 2 },
	point: 2
};

const NAMES: Record<Lang, Names> = { en: ENGLISH, sv: SWEDISH, uk: UKRAINIAN };

/** Below a hundred; 0 is said only when it is the whole number. */
function belowHundred(n: number, names: Names): number {
	if (n < 20) return n === 0 ? 0 : names.small[n];
	return names.tens[Math.floor(n / 10) - 2] + (n % 10 ? names.small[n % 10] : 0);
}

function belowThousand(n: number, names: Names): number {
	const hundreds = Math.floor(n / 100);
	return (hundreds ? names.hundreds[hundreds - 1] : 0) + belowHundred(n % 100, names);
}

/** Syllables of a whole number written in digits. */
export function wholeNumber(digits: string, lang: Lang): number {
	const names = NAMES[lang];
	const n = Number(digits);
	// 007, and what is too long to be a quantity: digit by digit, the zero as "oh"
	if ((digits.length > 1 && digits[0] === '0') || digits.length > 12)
		return [...digits].reduce((sum, d) => sum + (d === '0' ? 1 : names.small[Number(d)]), 0);
	if (n === 0) return names.small[0];

	if (lang === 'en') {
		const oh = (last: number) => (last ? (last < 10 ? 1 : 0) + belowHundred(last, names) : 0);
		if (n > 100 && n < 1000 && n % 100 && n % 100 < 10)
			return belowHundred(Math.floor(n / 100), names) + oh(n % 100);
		if ((n >= 1010 && n < 2000) || (n >= 2010 && n < 2100))
			return belowHundred(Math.floor(n / 100), names) + (n % 100 ? oh(n % 100) : 2);
	}
	if (lang === 'sv' && n >= 1100 && n < 2000)
		return belowHundred(Math.floor(n / 100), names) + 2 + belowHundred(n % 100, names);

	let sum = belowThousand(n % 1000, names);
	let rest = Math.floor(n / 1000);
	for (let i = 0; rest > 0; i++, rest = Math.floor(rest / 1000)) {
		const group = rest % 1000;
		if (!group) continue;
		// "tusen", "тисяча" need no one before them; "one thousand" does
		const alone = group === 1 && lang !== 'en' && i === 0;
		sum += (alone ? 0 : belowThousand(group, names)) + names.scale[i](group);
	}
	return sum;
}

/** перший, другий ... without their endings, 0 to 19; then 20 to 90 and 100 to 900. */
const UKRAINIAN_ORDINALS = {
	small: [2, 1, 1, 1, 2, 1, 1, 1, 1, 2, 2, 4, 3, 3, 4, 3, 3, 3, 4, 4],
	tens: [2, 2, 3, 3, 3, 3, 4, 3],
	hundreds: [1, 2, 2, 4, 3, 3, 3, 3, 4]
};

/** Only the last word of a number takes the ending: двадцять перший. */
function ukrainianOrdinal(n: number): number {
	const { small, tens, hundreds } = UKRAINIAN_ORDINALS;
	const two = n % 100;
	const own = two > 20 && n % 10 ? n % 10 : two || n % 1000;
	const rest = n - own;
	const before = rest ? wholeNumber(String(rest), 'uk') : 0;
	if (own >= 100) return before + hundreds[own / 100 - 1];
	if (own >= 20) return before + tens[own / 10 - 2];
	if (own || !n) return before + small[own];
	// тисячний, двотисячний, п'ятитисячний
	const thousands = n / 1000;
	if (thousands >= 1000) return wholeNumber(String(n), 'uk');
	return 2 + (thousands === 1 ? 0 : thousands < 4 ? 1 : ukrainianOrdinal(thousands) + 1);
}

/** What the end of a word written onto digits is said with: 5-й п'ятий, 5-го п'ятого, 5-ти п'яти. */
function ukrainianEnding(ending: string, n: number): number {
	const unit = n % 100 > 10 && n % 100 < 20 ? 0 : n % 10;
	const vowels = ending.match(/[аеєиіїоуюя]/g)?.length ?? 0;
	// двох, трьох
	if (ending === 'х' && (n === 2 || n === 3)) return 0;
	if (/^[йхм]$/.test(ending)) return 1;
	if (/^(?:го|му|ї)$/.test(ending)) return 2;
	// п'ятою but третю; першими but сьоми, восьми
	if (ending === 'ю') return unit === 3 ? 1 : 2;
	if (ending === 'ми') return unit === 7 || unit === 8 ? 1 : 2;
	return vowels;
}

/** första, andra ... nittonde, whole; 20 and up below. */
const SWEDISH_ORDINALS = [2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 2, 2, 3, 3, 3, 3, 3, 3, 3];

function swedishOrdinal(n: number): number {
	const own = n % 100 < 20 ? n % 100 : n % 10;
	// tjugonde, hundrade, tusende: the number and an ending
	if (n && !own) return wholeNumber(String(n), 'sv') + 1;
	return SWEDISH_ORDINALS[own] + (n > own ? wholeNumber(String(n - own), 'sv') : 0);
}

/** Letters after a number that stand for a word or are named: 3am, 6ft, 40oz (a forty-ounce), 100k. */
const UNITS: Record<string, number> = { ft: 1, oz: 1, lb: 1, hr: 1, km: 4, cm: 4, mm: 4 };
const SWEDISH_UNITS: Record<string, number> = { ...UNITS, kr: 2, st: 2 };

/** What letters written onto digits add: "2nd", "60s", "3am"; the ordinals are done before. */
function endingSyllables(n: number, ending: string, lang: Lang): number {
	if (!ending) return 0;
	const units = lang === 'sv' ? SWEDISH_UNITS : UNITS;
	if (units[ending] !== undefined) return units[ending];
	if (ending === 'nd') return 1;
	if (ending === 'th') return n % 10 === 0 && n % 100 >= 20 ? 1 : 0;
	if (ending === 'st' || ending === 'rd') return 0;
	// sixes, twenty-sixes
	if (ending === 's') return n % 10 === 6 && n % 100 !== 16 ? 1 : 0;
	if (/^[ap]m$/.test(ending)) return 2;
	return /[aeiouy]/.test(ending) ? 1 : ending.length;
}

/**
 * A number as written, with what clings to it: "1,000", "5:30", "3.5", "80s", "21st", "1:a", "80-х"
 * is the number here and its ending in `ending`.
 */
export function numberSyllables(text: string, ending: string, lang: Lang): number {
	const names = NAMES[lang];
	const parts = text.replace(/[.,](?=\d{3}(?:\D|$))/g, '').split(/([.,:])/);
	const n = Number(parts[parts.length - 1]);
	if (parts.length === 1 && parts[0].length <= 9) {
		if (lang === 'uk' && /^\p{Script=Cyrillic}/u.test(ending))
			return ukrainianOrdinal(n) + ukrainianEnding(ending, n);
		if (lang === 'sv' && /^[ae]$/.test(ending)) return swedishOrdinal(n);
	}
	let sum = wholeNumber(parts[0], lang);
	for (let i = 1; i < parts.length; i += 2) {
		// "5:00" is five
		if (parts[i] === ':') sum += /^0+$/.test(parts[i + 1]) ? 0 : wholeNumber(parts[i + 1], lang);
		else sum += names.point + wholeNumber(parts[i + 1], lang);
	}
	return sum + endingSyllables(n, ending, lang);
}

/** "&", "%", "$": 0 for a sign nobody says. */
export function symbolSyllables(symbol: string, lang: Lang): number {
	return NAMES[lang].symbols[symbol] ?? 0;
}
