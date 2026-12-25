import { describe, expect, it } from 'vitest';
import lists from './fixtures/words.json';
import {
	countLine,
	countWord,
	detectLanguage,
	detectLanguages,
	insideBrackets,
	type Lang
} from './syllables';

// Word lists: 345 English, 345 Swedish and 330 Ukrainian words drawn at random from the lyrics of
// ui/inspiration-songs.json, their syllables set by hand. Every third word was held out: the rules
// were written against `tuned` alone.
type Part = 'tuned' | 'heldOut';
const words = (lang: Lang, part: Part): [string, number][] =>
	Object.entries(lists[lang][part]).flatMap(([n, text]) =>
		text.split(' ').map((w): [string, number] => [w, Number(n)])
	);
const misses = (lang: Lang, part: Part) =>
	words(lang, part)
		.filter(([w, n]) => countWord(w, lang) !== n)
		.map(([w, n]) => `${w}: ${countWord(w, lang)}, not ${n}`);

/** "a:1 table:2": each counted as told. */
const expectCounts = (lang: Lang, text: string) => {
	const told = text.trim().split(/\s+/);
	const got = told.map((t) => {
		const word = t.slice(0, t.lastIndexOf('/'));
		return `${word}/${countWord(word, lang)}`;
	});
	expect(got).toEqual(told);
};

describe('word lists', () => {
	it.each(['en', 'sv', 'uk'] as const)('%s: at least 300 words', (lang) => {
		expect(words(lang, 'tuned').length + words(lang, 'heldOut').length).toBeGreaterThanOrEqual(300);
	});

	it.each(['en', 'sv', 'uk'] as const)('%s: the words the rules were written with', (lang) => {
		// "rasgueado" is Spanish
		expect(misses(lang, 'tuned')).toEqual(lang === 'en' ? ['rasgueado: 3, not 4'] : []);
	});

	it.each(['en', 'sv', 'uk'] as const)('%s: at least 97 %% of the words held out', (lang) => {
		const missed = misses(lang, 'heldOut');
		expect(missed.length / words(lang, 'heldOut').length, missed.join('; ')).toBeLessThan(0.03);
	});
});

describe('English', () => {
	it('leaves the silent e silent, inside a word too', () => {
		expectCounts('en', 'make/1 breathe/1 lifetime/2 homesick/2 lonely/2 careful/2 something/2');
		expectCounts('en', 'table/2 little/2 recipe/3 maybe/2 forever/3 tongue/1 unique/2');
	});

	it('takes a first part off only where a word is left', () => {
		expectCounts('en', 'hideous/3 onerous/3 tapering/3 forest/2 forestry/3 forehead/2 miner/2');
		expectCounts('en', 'forevermore/4 businesswoman/4 differentiate/5 familiarity/5');
	});

	it('sounds -ed and -es only where they are sung', () => {
		expectCounts(
			'en',
			'walked/1 loved/1 businesses/3 wanted/2 needed/2 troubled/2 naked/2 hundred/2 played/1'
		);
		expectCounts('en', 'times/1 roses/2 kisses/2 changes/2 tables/2 goes/1 headaches/2');
	});

	it('parts vowels that are two sounds, and only those', () => {
		expectCounts('en', 'quiet/2 lion/2 radio/3 video/3 piano/3 idea/3 poem/2 cruel/2 science/2');
		expectCounts(
			'en',
			'nation/2 special/2 friend/1 guitar/2 queen/1 beautiful/3 million/2 ocean/2'
		);
		expectCounts('en', 'Georgia/2 Georgetown/2 geography/4 nostalgia/3 woah/1 woaaah/1 Noah/2');
		expectCounts('en', 'being/2 created/3 creature/2 anyone/3 beyond/2 royal/2');
	});

	it('takes the reading singers use', () => {
		expectCounts('en', 'every/2 everything/3 fire/1 hour/1 power/2 evening/2 diamond/2 rhythm/2');
	});

	it('reads contractions', () => {
		expectCounts('en', "don't/1 can't/1 didn't/2 couldn't/2 I'll/1 it'll/2 we've/1 should've/2");
		expectCounts('en', "rose's/2 man's/1 runnin'/2 'cause/1 ma'am/1 y'all/1 o'clock/2 ev'ry/2");
		expectCounts('en', "rock'n'roll/3 they’re/1");
	});

	it('leaves out the syllable an apostrophe stands for', () => {
		expectCounts('en', "o'er/1 ne'er/1 e'er/1 whene'er/2 pow'r/1 flow'rs/1 heav'n/1 wint'r/2");
		expectCounts('en', "d'you/1 t'was/1 l'amour/2 y'know/2 c'mon/2 g'day/2");
	});

	it('holds a stretched vowel on one syllable', () => {
		expectCounts('en', 'oooh/1 yeeeah/1 looove/1 nooooo/1 baaaby/2 byeee/1 mmmm/1 shhh/1');
	});

	it('counts the parts of a hyphenated word, and stutters', () => {
		expectCounts('en', 'la-la-la/3 uh-huh/2 mm-hmm/2 T-shirt/2 b-b-baby/4 ninety-nine/3');
	});

	it('spells out letters, but not a shout', () => {
		expectCounts('en', 'DJ/2 TV/2 USA/3 BMW/5');
		expect(countLine('GIVE US LOVE').sung).toBe(3);
		expect(countLine('Born in the US').sung).toBe(5);
		// What is no word is spelled out in a shout as well
		expect(countLine('BORN IN THE USA').sung).toBe(6);
	});

	it('reads numbers out', () => {
		expectCounts('en', '7/2 21/3 100/3 365/6 808/3 1989/5 1900/4 1905/4 2000/3 2024/5 1,000/3');
		expectCounts('en', '80s/2 1st/1 2nd/2 20th/3 5:30/3 5:00/1 $5/3 50%/4 007/4 1000000/3');
	});

	it('reads the letters written onto a number', () => {
		expectCounts('en', '3am/3 2AM/3 7PM/4 5:30am/5 6ft/2 100k/4 40oz/3 3D/2 30th/3 26s/4');
		for (const text of ["It's 3am and I'm lonely", "It's 3 am and I'm lonely"])
			expect(countLine(text).sung).toBe(8);
		expect(countLine('Which one am I').sung).toBe(4);
	});

	it('hears the accents of borrowed words', () => {
		expectCounts('en', 'café/2 naïve/2 Beyoncé/3 Zoë/2 fiancée/3');
	});
});

describe('Swedish', () => {
	it('gives every vowel letter a syllable', () => {
		expectCounts('sv', 'älskar/2 människa/3 hundraåtta/4 boende/3 leende/3 historia/4 öar/2 ål/1');
	});

	it('knows the vowel pairs of loanwords', () => {
		expectCounts('sv', 'paus/1 Europa/3 museum/3 station/2 religion/3 teater/3 kreativ/3 naiv/2');
		expectCounts(
			'sv',
			'garage/2 garaget/3 jeans/1 cowboy/2 soul/1 outsäglig/4 protein/3 trailer/2'
		);
	});

	it('keeps apart the vowels Swedish has met by chance', () => {
		expectCounts('sv', 'museet/3 jubileet/4 kokain/3 beundra/3 treuddig/3 ideell/3 judaism/3');
		expectCounts('sv', 'egoist/3 ateist/3 jeep/1 trailer/2 Europa/3 leende/3');
	});

	it('sounds the silent e of a loanword once a letter follows it', () => {
		expectCounts('sv', 'live/1 livet/2 livets/2 tape/1 tapet/2 linet/2 viben/2 juicen/2 likes/1');
		expect(countLine('Jag älskar livet').sung).toBe(5);
		expectCounts('sv', 'blues/1 bluesen/2 beige/1');
	});

	it('takes the spoken form of Sverige', () => {
		expectCounts('sv', 'Sverige/2 Sveriges/2');
	});

	it('reads numbers out', () => {
		expectCounts('sv', '20/2 99/5 100/2 1989/9 2000/3 2024/7 3000000/4 1:a/2 80-talet/5 50%/5');
		expectCounts('sv', '4:e/2 8:e/3 11:e/2 20:e/3 24:e/4 40:e/4 100:e/3 101:a/4 3e/2 100kr/4');
	});

	it('takes digits parted by spaces for one number', () => {
		const line = countLine('10 000 steg', 'sv');
		expect(line.words.map((w) => [w.text, w.syllables])).toEqual([
			['10 000', 4],
			['steg', 1]
		]);
		expect(countLine('1 000 000 kronor', 'sv').sung).toBe(5);
		expect(countLine('10 000 reasons', 'en').sung).toBe(5);
		// A telephone number is none, nor are two numbers side by side in English
		expect(countLine('Ring 070 123 456', 'sv').words).toHaveLength(4);
		expect(countLine('555 123', 'en').words).toHaveLength(2);
	});

	it('keeps the English count of everyday English words', () => {
		expect(countLine('Baby, jag vill ha dig, love', 'sv').sung).toBe(7);
		expectCounts(
			'sv',
			"babe/1 hope/1 years/1 alone/2 sometimes/2 everything/3 sunshine/2 there's/1 names/1"
		);
		// Words of both, and Swedish ones that look English, stay Swedish
		expectCounts('sv', 'rike/2 same/2 store/2 ocean/3');
	});
});

describe('Ukrainian', () => {
	it('counts vowel letters', () => {
		expectCounts('uk', "її/2 п'ять/1 п’ять/1 під'їзд/2 дев'яносто/4 життя/2 щастя/2 Європа/3");
	});

	it('gives a word without a vowel no syllable', () => {
		expectCounts('uk', 'в/0 з/0 й/0 ж/0');
		expect(countLine('Йшов я в ліс з тобою').sung).toBe(6);
	});

	it('does not count stress marks, in either Unicode form of й and ї', () => {
		expectCounts('uk', 'за\u0301мок/2 замо\u0301к/2 мої\u0301/2');
		expect(countWord('мій їжак'.normalize('NFD'), 'uk')).toBe(3);
	});

	it('holds stretched vowels, but not two that are two', () => {
		expectCounts('uk', 'ооой/1 нііі/1 зоопарк/3 гей-гей/2 ммм/1');
	});

	it('takes a Latin i typed by accident', () => {
		expect(countWord('мiсто', 'uk')).toBe(2);
	});

	it('spells out abbreviations and reads numbers', () => {
		expect(countLine('Лист із США та ДНК').sung).toBe(9);
		expectCounts('uk', '1/2 5/1 11/4 21/4 100/1 1000/3 2000/4 5000/3 1989/12 80-х/5');
		expect(countLine('СЛАВА ЗСУ').sung).toBe(5);
		expect(countLine('В НІЧ З ТОБОЮ').sung).toBe(4);
		expect(countLine('5 000 разів').sung).toBe(5);
	});

	it('reads ordinals with their endings', () => {
		expectCounts('uk', '1-й/2 2-й/2 4-й/3 8-й/2 14-й/5 20-й/3 21-й/4 40-й/4 100-й/2 2000-й/4');
		expectCounts('uk', '2-го/3 5-го/3 1-ї/3 3-ю/2 5-ю/3 1990-х/10 80-ті/5 2-х/1 4-х/3 7-ми/2');
	});

	it('counts English words in a Ukrainian line as English', () => {
		expect(countLine('Скажи мені love you').sung).toBe(6);
	});
});

describe('a line', () => {
	it('counts round brackets apart and tags not at all', () => {
		const line = countLine('[Verse 1] Stay with me (stay with me now) tonight [Break]');
		expect([line.sung, line.aside]).toEqual([5, 4]);
		expect(line.words.map((w) => w.text)).not.toContain('Verse');
	});

	it('finds an open bracket closed by the end of the line', () => {
		const line = countLine('Hold on (hold on');
		expect([line.sung, line.aside]).toEqual([2, 2]);
	});

	it('follows a bracket over its rows, and only a closed one', () => {
		expect(insideBrackets(['hold on (ooh', 'ooh', 'ooh) now', 'hold on'])).toEqual([
			false,
			true,
			true,
			false
		]);
		const none = [false, false, false];
		expect(insideBrackets(['hold (on', 'to me', 'now'])).toEqual(none);
		expect(insideBrackets(['hold (on', '', 'to me)'])).toEqual(none);
		expect(insideBrackets(['hold (on', 'to me (now)', 'ooh)'])).toEqual(none);
		const line = countLine('ooh ooh) now', 'en', true);
		expect([line.sung, line.aside]).toEqual([1, 2]);
	});

	it('says where each word stands', () => {
		const text = '«Ти — моє», [Hook] she’s runnin’… x2 word—word';
		const { words } = countLine(text, 'en');
		expect(words.map((w) => w.text)).toEqual(['Ти', 'моє', 'she’s', 'runnin’', 'word', 'word']);
		for (const w of words) expect(text.slice(w.start, w.end)).toBe(w.text);
	});

	it('has nothing to count in an empty one', () => {
		for (const text of ['', '   ', '[Chorus]', '...', '[Ver'])
			expect(countLine(text)).toMatchObject({ sung: 0, aside: 0, words: [] });
	});
});

describe('language', () => {
	it('tells the three apart', () => {
		expect(detectLanguage('The river runs beneath the moon')).toBe('en');
		expect(detectLanguage('Jag gick längs med stranden')).toBe('sv');
		expect(detectLanguage('Natten kommer hem till dig')).toBe('sv');
		expect(detectLanguage('Вечір над містом')).toBe('uk');
	});

	it('falls back where nothing tells', () => {
		expect(detectLanguage('La la la')).toBe('en');
		expect(detectLanguage('La la la', 'sv')).toBe('sv');
	});

	it('lets the song decide for its weak lines, and leaves a clear line in another language', () => {
		const lines = [
			'Jag ser dig när natten kommer',
			'Na na na',
			'I just want to love you, baby',
			'Över havet, över bergen'
		];
		expect(detectLanguages(lines)).toEqual(['sv', 'sv', 'en', 'sv']);
	});

	it('can be overridden', () => {
		expect(countLine('rike', 'en').sung).toBe(1);
		expect(countLine('rike', 'sv').sung).toBe(2);
		expect(countLine('hope').lang).toBe('en');
	});
});
