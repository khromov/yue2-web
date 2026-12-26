import { describe, expect, it } from 'vitest';
import { readDictionary, readEnglish, sayNumber } from './english';
import { SPACE } from './types';

/** As the file has them: a word, a tab, its sounds. */
const dictionary = readDictionary(
	[
		"'cause\tk ə z",
		'away\tə w ˈeɪ',
		'bay\tb ˈeɪ',
		'dollars\td ˈɑː l ɚ z',
		'eighties\tˈeɪ t i z',
		'eight\tˈeɪ t',
		'every\tˈɛ v ɚ ɹ i',
		'five\tf ˈaɪ v',
		'four\tf ˈɔːɹ',
		'hope\th ˈoʊ p',
		'love\tl ˈʌ v',
		'oh\tˈoʊ',
		'running\tɹ ˈʌ n ɪ ŋ',
		'the\tð ə',
		'thirty\tθ ˈɜː ɹ ɾ i',
		'three\tθ ɹ ˈiː',
		'twenty\tt w ˈɛ n t i',
		'us\tˈʌ s'
	].join('\n')
);
/** Words as they are said, with what stands between them. */
const said = (line: string) =>
	readEnglish(line, dictionary)
		.map(({ sign, stress }) => (sign === SPACE ? ' ' : ['', 'ˈ', 'ˌ'][stress] + sign))
		.join('');

describe('readEnglish', () => {
	it.each([
		['Love the bay', 'lˈʌv ðə bˈeɪ.'],
		// marks are rests, and a line without one is given its end
		['Oh, love... away!', 'ˈoʊ, lˈʌv… əwˈeɪ!'.replace(/([,…]) /g, '$1')],
		['Away,', 'əwˈeɪ.'],
		['“Love” — away?', 'lˈʌv—əwˈeɪ?'],
		// a small word in a line is said lightly, whatever the dictionary has
		['’Cause I love', 'kʌz aɪ lˈʌv.'],
		// a vowel held is no other word
		['Looove', 'lˈʌv.'],
		// what is left off a word is left off its sounds; an ending goes on
		["Runnin'", 'ɹˈʌnɪn.'],
		["Hope's", 'hˈoʊps.'],
		["Love's", 'lˈʌvz.'],
		// numbers
		['24', 'twˈɛnti fˈɔːɹ.'],
		['$20', 'twˈɛnti dˈɑːlɚz.'],
		['80s', 'ˈeɪtiz.'],
		['808', 'ˈeɪt ˈoʊ ˈeɪt.'],
		['5:30', 'fˈaɪv θˈɜːɹɾi.'],
		// capitals spelled out, and a word shouted
		['USA', 'jˈuː ˈɛs ˈeɪ.'],
		['LOVE US AWAY', 'lˈʌv ˈʌs əwˈeɪ.'],
		// one spelling, two words
		['live away', 'lˈɪv əwˈeɪ.'],
		['going live', /lˈaɪv\.$/],
		['tears', 'tˈɪɹz.'],
		['tears us', 'tˈɛɹz ˈʌs.'],
		['wind', 'wˈɪnd.'],
		// no dictionary has it: by rule, with a stress
		['Zorka', 'zˈɔːɹkæ.'],
		['Shane', 'ʃˈeɪn.'],
		['Bright', 'bɹˈaɪt.'],
		['Zafé', 'zˈæfeɪ.'],
		['Bay’s', 'bˈeɪz.']
	])('says %s', (line, sounds) => {
		if (typeof sounds === 'string') expect(said(line)).toBe(sounds);
		else expect(said(line)).toMatch(sounds);
	});

	it('knows where each word is written, and all that is said for a number at the number', () => {
		const sounds = readEnglish('  love 24 away', dictionary);
		expect([...new Set(sounds.map((s) => s.at))].filter((at) => at >= 0)).toEqual([2, 7, 10]);
		expect(sounds.filter((s) => s.at === 7).map((s) => s.sign)).toEqual(
			't w ɛ n t i f ɔːɹ'.split(' ')
		);
	});

	it('has nothing to say where there are no words', () => {
		for (const line of ['', '   ', '...', '♪ — ♪', '(', 'Привіт'])
			expect(readEnglish(line, dictionary).filter((s) => s.at >= 0)).toEqual([]);
	});

	it('knows a vowel, which can be held, from an r', () => {
		const vowels = readEnglish('every three', dictionary).filter((s) => s.vowel);
		expect(vowels.map((s) => s.sign)).toEqual(['ɛ', 'ɚ', 'i', 'iː']);
	});
});

describe('sayNumber', () => {
	it.each([
		['0', 'zero'],
		['13', 'thirteen'],
		['101', 'one oh one'],
		['110', 'one hundred ten'],
		['500', 'five hundred'],
		['007', 'oh oh seven'],
		['1905', 'nineteen oh five'],
		['1999', 'nineteen ninety nine'],
		['1900', 'nineteen hundred'],
		['2000', 'two thousand'],
		['2024', 'twenty twenty four'],
		['1000000', 'one million'],
		['12345', 'twelve thousand three hundred forty five']
	])('%s is %s', (digits, words) => expect(sayNumber(digits).join(' ')).toBe(words));
});
