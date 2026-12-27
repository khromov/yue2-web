// Ukrainian numbers in words, as they are counted in lyrics/numbers.ts: 1989 is a whole number, and
// 1989 року an ordinal. Which form a number has goes by the word after it, as far as that shows.

const SMALL =
	"нуль один два три чотири п'ять шість сім вісім дев'ять десять одинадцять дванадцять тринадцять чотирнадцять п'ятнадцять шістнадцять сімнадцять вісімнадцять дев'ятнадцять".split(
		' '
	);
const TENS = "двадцять тридцять сорок п'ятдесят шістдесят сімдесят вісімдесят дев'яносто".split(
	' '
);
const HUNDREDS = "сто двісті триста чотириста п'ятсот шістсот сімсот вісімсот дев'ятсот".split(' ');

/** What is counted: with 1, with 2 to 4, with more. */
type Counted = readonly [one: string, few: string, many: string];
const SCALES: readonly Counted[] = [
	['тисяча', 'тисячі', 'тисяч'],
	['мільйон', 'мільйони', 'мільйонів'],
	['мільярд', 'мільярди', 'мільярдів']
];
const SIGNS: Record<string, Counted> = {
	'%': ['відсоток', 'відсотки', 'відсотків'],
	$: ['долар', 'долари', 'доларів'],
	'€': ['євро', 'євро', 'євро'],
	'£': ['фунт', 'фунти', 'фунтів'],
	'₴': ['гривня', 'гривні', 'гривень'],
	'°': ['градус', 'градуси', 'градусів']
};
/** Signs that stand for themselves. */
export const SIGN_WORDS: Record<string, string> = {
	'&': 'і',
	'+': 'плюс',
	'#': 'номер',
	'№': 'номер',
	'@': 'равлик'
};
export const isCounted = (sign: string): boolean => Object.hasOwn(SIGNS, sign);

/** For a sign alone, or with the number before it. */
export function saySign(sign: string, digits = ''): string {
	return digits && !/^\d+$/.test(digits) ? SIGNS[sign][1] : counted(SIGNS[sign], digits || '5');
}

function counted([one, few, many]: Counted, digits: string): string {
	const last = Number(digits.slice(-2));
	if (last > 10 && last < 20) return many;
	return last % 10 === 1 ? one : last % 10 > 1 && last % 10 < 5 ? few : many;
}

type Gender = 'he' | 'she' | 'it';
/** What songs count that is feminine, by how it begins. */
const SHE =
	/^(?:верст|весн|вулиц|годин|гривн|доб|дорог|душ|дівч(?!ат)|жінк|зим|зір|квітк|книг|людин|мрі|ніч|ног|ноч|пісн|рук|свіч|секунд|сестр|сльоз|стін|сторін|тисяч|троянд|хвилин|хмар)/;
/** "1 серце", "1 хвиля": what the word after it tells. */
function genderBy(next: string): Gender {
	if (SHE.test(next)) return 'she';
	return /[оеє]$/.test(next) ? 'it' : /[ая]$/.test(next) ? 'she' : 'he';
}

function belowThousand(n: number, gender: Gender): string[] {
	const [hundreds, tens, small] = [Math.floor(n / 100), Math.floor((n % 100) / 10), n % 10];
	const out = hundreds ? [HUNDREDS[hundreds - 1]] : [];
	const rest = tens > 1 ? small : n % 100;
	if (tens > 1) out.push(TENS[tens - 2]);
	if (rest === 1) out.push({ he: 'один', she: 'одна', it: 'одне' }[gender]);
	else if (rest === 2) out.push(gender === 'she' ? 'дві' : 'два');
	else if (rest) out.push(SMALL[rest]);
	return out;
}

/** `next`: the word after it. */
export function sayNumber(digits: string, next = ''): string[] {
	const n = Number(digits);
	// 007, and what is too long to be a quantity
	if ((digits.length > 1 && digits[0] === '0') || digits.length > 12)
		return [...digits].map((d) => SMALL[Number(d)]);
	if (!n) return [SMALL[0]];
	const out: string[] = [];
	for (let scale = SCALES.length; scale > 0; scale--) {
		const group = Math.floor(n / 1000 ** scale) % 1000;
		if (!group) continue;
		// "тисяча" needs no one before it
		if (scale > 1 || group > 1) out.push(...belowThousand(group, scale === 1 ? 'she' : 'he'));
		out.push(counted(SCALES[scale - 1], String(group)));
	}
	return [...out, ...belowThousand(n % 1000, genderBy(next))];
}

/** перший, другий ... without their endings. */
const ORDINALS =
	"нульов перш друг трет четверт п'ят шост сьом восьм дев'ят десят одинадцят дванадцят тринадцят чотирнадцят п'ятнадцят шістнадцят сімнадцят вісімнадцят дев'ятнадцят".split(
		' '
	);
const ORDINAL_TENS =
	"двадцят тридцят сороков п'ятдесят шістдесят сімдесят вісімдесят дев'яност".split(' ');
const ORDINAL_HUNDREDS =
	"сот двохсот трьохсот чотирьохсот п'ятсот шістсот сімсот вісімсот дев'ятсот".split(' ');
/** The last letters of what is written onto the digits, and what an ordinal ends in then. */
const ENDINGS: [RegExp, hard: string, soft: string][] = [
	[/й$/, 'ий', 'ій'],
	[/го$/, 'ого', 'ього'],
	[/му$/, 'ому', 'ьому'],
	[/ми$/, 'ими', 'іми'],
	[/м$/, 'им', 'ім'],
	[/х$/, 'их', 'іх'],
	[/ї$/, 'ої', 'ьої'],
	[/[ая]$/, 'а', 'я'],
	[/[еє]$/, 'е', 'є'],
	[/ю$/, 'ою', 'ьою'],
	[/у$/, 'у', 'ю'],
	[/і$/, 'і', 'і']
];
/** "5-ти", "2-х", "7-ми": no ordinals, but so many of something. */
const OF_SO_MANY: Record<string, string> = {
	'2х': 'двох',
	'3х': 'трьох',
	'4х': 'чотирьох',
	'7ми': 'семи',
	'8ми': 'восьми'
};
const YEARS: Record<string, string> = { рік: 'й', року: 'го', році: 'му', роком: 'м' };

/** "90-ті", "1-ша", "5-го": digits with letters written onto them. null: they are no ending. */
export function sayWithEnding(digits: string, ending: string): string[] | null {
	const n = Number(digits);
	if (!Number.isSafeInteger(n) || digits.length > 6 || !/^[а-яіїєґ]{1,3}$/.test(ending))
		return null;
	const many = OF_SO_MANY[digits + ending];
	if (many) return [many];
	// п'яти, десяти, двадцяти
	if (ending === 'ти' && /ь$/.test(SMALL[n] ?? TENS[n / 10 - 2] ?? ''))
		return [(SMALL[n] ?? TENS[n / 10 - 2]).replace(/шість$/, 'шесть').replace(/ь$/, 'и')];
	const [, hard, soft] = ENDINGS.find(([as]) => as.test(ending)) ?? [];
	if (!hard || !soft) return null;
	const two = n % 100;
	const own = two > 20 && n % 10 ? n % 10 : two || n % 1000;
	const before = n - own ? sayNumber(String(n - own)) : [];
	if (!own && n) {
		if (n % 1000 || n > 9000) return null;
		return [
			`${['', 'двох', 'трьох', 'чотирьох', "п'яти", 'шести', 'семи', 'восьми', "дев'яти"][n / 1000 - 1]}тисячн${hard}`
		];
	}
	const stem =
		own >= 100
			? ORDINAL_HUNDREDS[own / 100 - 1]
			: own >= 20
				? ORDINAL_TENS[own / 10 - 2]
				: ORDINALS[own];
	return [...before, stem + (own === 3 ? soft : hard)];
}

/** "у 1991 році": the year is an ordinal, in the same case. null: it is none. */
export function sayYear(digits: string, next: string): string[] | null {
	const n = Number(digits);
	return n >= 1000 && n < 2100 && Object.hasOwn(YEARS, next)
		? sayWithEnding(digits, YEARS[next])
		: null;
}
