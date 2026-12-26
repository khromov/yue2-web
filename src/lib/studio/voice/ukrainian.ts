// Ukrainian for a voice: a line's words, where each is stressed, and what is written in figures and
// signs. How a word is said once that is known is in ukrainian-sounds.ts. All of it is this project's
// own; the stresses are looked up in a dictionary that is handed in (stress-book.ts).

import { countWord } from '../lyrics/syllables';
import { HUMMED, SPELLED } from '../lyrics/ukrainian';
import type { StressBook } from './stress-book';
import { SPACE, type ReadSound } from './types';
import {
	isCounted,
	sayNumber,
	saySign,
	sayWithEnding,
	sayYear,
	SIGN_WORDS
} from './ukrainian-numbers';
import { isVowelLetter, soundsOf, type Letter } from './ukrainian-sounds';

const words = (text: string) => new Set(text.split(' '));

/** Small words that lean on others and have no stress in a line. */
const LIGHT = words(
	'а б без би бо в від для до ж же за з зі із і й крізь між на над не ні о об од по при про під та те то у хай хоч що щоб як з-за'
);
/** Those without a vowel are said together with the word after them, or with the one before. */
const LEANS_ON_NEXT = words('в з');
const LEANS_ON_LAST = words('б ж й');

/** Pronouns that are stressed on their first vowel after a preposition: мене́, but до ме́не. */
const DRAWN_BACK = words(
	'мене тебе себе того цього кого чого всього усього тому цьому чому кому всьому'
);
const PREPOSITIONS = words(
	'без біля в від для до за з зі із коло крізь між на над о об од перед по поза при про проти під ради серед у через після навколо замість'
);

const marked = (list: string) =>
	new Map(list.split(' ').map((w) => [w.replace('+', ''), w.indexOf('+') + 1] as const));
/** Stresses that the dictionary doesn't have, or not as they mostly are; "+" is before the vowel. */
const OURS = marked(
	"йог+о ї+ї мог+о ког+о том+у нь+ого нь+ому н+еї н+ею н+ими к+иїв к+иєва к+иєві рок+и ім'+я"
);
/**
 * Written the same: many of something (слова́, зо́рі), and "of one" (до сло́ва, до зорі́). What stands
 * before tells: a preposition, or an ending like that of "твоєї" and "твого".
 */
const MANY = marked(
	'слов+а пол+я в+ікна с+ела т+епла з+ірки з+орі с+естри в+ерби в+есни г+ори р+уки н+оги з+ими ст+іни сль+ози щ+оки д+уші'
);
const OF_ONE = marked(
	'сл+ова п+оля вікн+а сел+а тепл+а зірк+и зор+і сестр+и верб+и весн+и гор+и рук+и ног+и зим+и стін+и сльоз+и щок+и душ+і'
);
const BEFORE_ONE =
	/^(?:без|біля|від|для|до|з|замість|зі|із|коло|крім|навколо|після|серед)$|(?:ого|ої|єї)$/;
/** "на зорі́", "в душі́" are of one as well, but "в го́ри" are many. */
const isOne = (text: string, before: string) =>
	BEFORE_ONE.test(before) || (text.endsWith('і') && /^(?:в|у|на|при)$/.test(before));

/** Latin letters by the Ukrainian ones that sound most like them: the longest first. */
const LATIN: [string, string][] =
	'sch=ш tch=ч igh=ай sh=ш ch=ч th=т ph=ф wh=в ck=к qu=кв zh=ж kh=х ee=і ea=і oo=у ou=ау ow=оу ay=ей ai=ей ey=і oy=ой a=а b=б c=к d=д e=е f=ф g=ґ h=г i=і j=дж k=к l=л m=м n=н o=о p=п q=к r=р s=с t=т u=у v=в w=в x=кс y=і z=з'
		.split(' ')
		.map((rule) => rule.split('=') as [string, string]);
/** Latin letters that slip into a Ukrainian word because they look the same. */
const LOOKALIKES: Record<string, string> = {
	a: 'а',
	c: 'с',
	e: 'е',
	i: 'і',
	k: 'к',
	m: 'м',
	o: 'о',
	p: 'р',
	t: 'т',
	x: 'х',
	y: 'у'
};
const LETTER_NAMES: Record<string, string> = {
	й: 'йот',
	к: 'ка',
	л: 'ел',
	м: 'ем',
	н: 'ен',
	р: 'ер',
	с: 'ес',
	ф: 'еф',
	х: 'ха',
	ш: 'ша',
	щ: 'ща'
};
const nameOf = (c: string) => LETTER_NAMES[c] ?? (isVowelLetter(c) ? c : `${c}е`);
/** Those of Latin letters: діджей. */
const LATIN_NAMES: Record<string, string> = Object.fromEntries(
	"a=ей b=бі c=сі d=ді e=і f=еф g=джі h=ейч i=ай j=джей k=кей l=ел m=ем n=ен o=о p=пі q=к'ю r=ар s=ес t=ті u=ю v=ві w=даблю x=екс y=вай z=зет"
		.split(' ')
		.map((name) => name.split('=') as [string, string])
);
/** What is measured in figures. */
const UNITS: Record<string, string> = {
	км: 'кілометрів',
	м: 'метрів',
	см: 'сантиметрів',
	кг: 'кілограмів',
	год: 'годин',
	хв: 'хвилин',
	грн: 'гривень'
};

/** A word to be said, in small Ukrainian letters. */
interface Word {
	at: number;
	/** With "+" before the vowel whose stress is known, if it is. */
	text: string;
	/** It is written with a capital, though no sentence begins with it. */
	name: boolean;
}
type Piece = Word | { mark: string };

const STRESS = /[\u0300\u0301]/g;
const TOKEN =
	/(\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+(?!\d)|\d+(?:[.,:]\d+)*)(?:([-\u2010\u2011]?)(\p{Script=Cyrillic}{1,3})(?![\p{L}\p{M}]))?|[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*|°[CСFcсf]?|[&+%$€£₴#№@]|\.{2,}|[,.!?;:…—–]|\s-\s/gu;

/** One written word in the letters we read; a stress somebody wrote is before its vowel as "+". */
function lettersOf(token: string): string {
	const parts = token
		.toLowerCase()
		.normalize('NFD')
		// й, ї, ё and ў are letters, not marks
		.replace(/\p{Script=Cyrillic}[\u0306\u0308]/gu, (c) => c.normalize('NFC'))
		.replace(/(.)[\u0300\u0301]/gu, '+$1')
		.replace(/\p{M}/gu, '');
	let out = '';
	if (/\p{Script=Cyrillic}/u.test(parts) || /^\+?[aioy]$/.test(parts))
		out = parts.replace(/[a-z]/g, (c) => LOOKALIKES[c] ?? '');
	else {
		for (let rest = parts; rest;) {
			const rule = LATIN.find(([letters]) => rest.startsWith(letters));
			out += rule?.[1] ?? (/['+]/.test(rest[0]) ? rest[0] : '');
			rest = rest.slice(rule?.[0].length ?? 1);
		}
		// English and most of what else is written so is stressed early
		if (!out.includes('+')) out = out.replace(/[аеиіоуюя]/, '+$&');
	}
	// "любооов" is held, not another word
	return out.replace(/(\p{L})\1{2,}/gu, '$1');
}

function piecesOf(text: string): Piece[] {
	const even = text.replace(/[’ʼ‘`´′]/g, "'");
	const letters = even.replace(/[^\p{L}]/gu, '');
	const shouting = letters.length > 4 && letters === letters.toUpperCase();
	const out: Piece[] = [];
	/** "$20" is read "двадцять доларів". */
	let money = '';
	const tokens = [...even.matchAll(TOKEN)];
	/** The word that follows, as far as a number has to know it. */
	const after = (i: number) => (tokens[i + 1]?.[0] ?? '').toLowerCase().replace(STRESS, '');
	tokens.forEach((m, i) => {
		const [token, figures, hyphen, ending] = m;
		const at = m.index;
		const say = (list: readonly string[]) =>
			out.push(...list.map((w) => ({ at, text: w, name: false })));
		const last = out[out.length - 1];
		if (figures) {
			const written = ending?.toLowerCase() ?? '';
			const unit = !hyphen && UNITS[written];
			const [end, next] = unit ? ['', unit] : [written, after(i)];
			say(figuresOf(figures.replace(/\s/g, ''), end, next));
			if (unit) say([unit]);
			if (money) say([saySign(money, figures)]);
			money = '';
		} else if (isCounted(token[0])) {
			if (/\d/.test(even[at + 1] ?? '') && !/\d/.test(even[at - 1] ?? '')) money = token;
			else say([saySign(token[0], tokens[i - 1]?.[1])]);
		} else if (Object.hasOwn(SIGN_WORDS, token)) say([SIGN_WORDS[token]]);
		else if (/\p{L}/u.test(token)) {
			const first = !last || ('mark' in last && /[.!?…]/.test(last.mark));
			const capital = token[0] !== token[0].toLowerCase();
			const text = lettersOf(token);
			if (isSpelled(token, shouting)) {
				const latin = /[a-z]/i.test(token);
				const names = [...token.toLowerCase()].map((c) => (latin ? LATIN_NAMES[c] : nameOf(c)));
				// said as one word, with the stress on its end
				const whole = names.join('');
				say([token === 'США' ? 'сеше+а' : whole.replace(/([аеиіоуюяєї][^аеиіоуюяєї]*)$/, '+$1')]);
			} else out.push({ at, text, name: capital && !first && !shouting });
		} else {
			const mark = /^\.{2,}$/.test(token) ? '…' : /[–-]/.test(token) ? '—' : token;
			// "?!" and ". . ." are one rest
			if (last && !('mark' in last)) out.push({ mark });
		}
	});
	// without a full stop the last word breaks off
	const last = out[out.length - 1];
	if (last && 'mark' in last && /[,;:—]/.test(last.mark)) out.pop();
	if (out.length && !('mark' in out[out.length - 1])) out.push({ mark: '.' });
	return out;
}

/** США, ДНК, DJ: letter by letter, by the same count that gives them their notes. */
function isSpelled(token: string, shouting: boolean): boolean {
	if (!/^\p{Lu}{2,5}$/u.test(token)) return false;
	const small = token.toLowerCase();
	if (/\p{Script=Cyrillic}/u.test(token))
		return SPELLED.has(small) || (![...small].some(isVowelLetter) && !HUMMED.test(small));
	return !shouting && countWord(token, 'uk') >= token.length;
}

function figuresOf(figures: string, ending: string, next: string): string[] {
	const [whole, sign, rest] = figures.split(/([.,:])/);
	if (rest === undefined) {
		if (ending) return sayWithEnding(whole, ending) ?? [...sayNumber(whole, ending), ending];
		return sayYear(whole, next) ?? sayNumber(whole, next);
	}
	// "5:30" is a time, "3,5" a fraction
	if (sign === ':') return [...sayNumber(whole), ...(/^0+$/.test(rest) ? [] : sayNumber(rest))];
	return [...sayNumber(whole), 'кома', ...sayNumber(rest)];
}

// ------------------------------------------------------------------------------------ stress

/** After how many of its letters a word is stressed; 0: nowhere. */
function stressOf({ text, name }: Word, before: string, twice: boolean, book: StressBook): number {
	const written = text.indexOf('+');
	if (written >= 0) return written + 1;
	const vowels = [...text].flatMap((c, i) => (isVowelLetter(c) ? [i + 1] : []));
	if ((LIGHT.has(text) && !twice) || !vowels.length) return 0;
	if (vowels.length === 1) return vowels[0];
	if (DRAWN_BACK.has(text) && PREPOSITIONS.has(before)) return vowels[0];
	const ours = OURS.get(text) ?? (isOne(text, before) ? OF_ONE : MANY).get(text);
	if (ours) return ours;
	const capital = text[0].toUpperCase() + text.slice(1);
	// "Верба́" at a line's start is the tree, and "Ве́рба" within it somebody's name
	const forms = name ? [capital, text] : [text, capital];
	for (const form of forms) {
		// where it has two, the later is what most people say: помилка, також
		const found = book.find(form)?.at(-1);
		if (found) return found;
	}
	return guess(text, vowels, forms, book);
}

/** For a word in no dictionary: as a word that it ends in, or begins like; else by its ending. */
function guess(text: string, vowels: number[], forms: string[], book: StressBook): number {
	// "замріялась", "кіберсон"
	const back = text.replace(/с[ья]$/, '');
	if (back !== text) {
		const found = book.find(back)?.at(-1);
		if (found) return found;
	}
	for (let i = 1; i <= text.length / 2 && text.length - i >= 5; i++) {
		const found = book.find(text.slice(i))?.at(-1);
		if (found) return i + found;
	}
	const [like] = forms.map((f) => book.like(f)).sort((a, b) => b.shared - a.shared);
	const stress = like.stress.at(-1) ?? 0;
	if (like.shared >= 4 && like.shared >= text.length - 4 && stress && stress <= like.shared)
		return stress;
	return byEnding(text, vowels);
}

/** What is put onto a word to bend it, the longest first: it has the stress less often than not. */
const BENT =
	/(?:ти(?:му|ме|меш|мемо|мете|муть)|істю|ість|і(?:єю|ями|ям|ях|я|ї|ю|й)|вши|учи|ючи|л[аои]|ти|ого|ому|ими|іми|ами|ями|[оеє]ю|ємо|єте|имо|ите|їмо|їте|о[їю]|ові|еві|[иії][йхм]|[ая][хм]|[оеє]м|[єиї]ш|[уюая]ть|[иї]ть|[ії]в|[аеиіоуюяєї]|ь)$/;

/** `vowels`: after how many letters each is. */
export function byEnding(text: string, vowels: readonly number[]): number {
	const stem = text.replace(/с[яь]$/, '').replace(BENT, '').length;
	return vowels.findLast((at) => at <= stem) ?? vowels[0];
}

// ------------------------------------------------------------------------------------ a line

/** A line's sounds, with the spaces and the marks between its words; none if there is no word in it. */
export function readUkrainian(text: string, book: StressBook): ReadSound[] {
	const pieces = piecesOf(text);
	const out: ReadSound[] = [];
	/** Letters of words that are said in one breath. */
	let held: Letter[] = [];
	const rest = (sign: string) => {
		if (out.length && out[out.length - 1].at >= 0)
			out.push({ sign, stress: 0, vowel: false, at: -1 });
	};
	const release = () => {
		if (!held.length) return;
		const said = soundsOf(held);
		if (said.length) rest(SPACE);
		out.push(...said);
		held = [];
	};
	pieces.forEach((piece, i) => {
		if ('mark' in piece) {
			release();
			return rest(piece.mark);
		}
		const wordAt = (k: number) => {
			const p = pieces[k];
			return p && 'text' in p ? p.text : '';
		};
		const [before, next] = [wordAt(i - 1), wordAt(i + 1)];
		// "на-на-на" is no "on": what is said twice is sung
		const twice = piece.text === before || piece.text === next;
		const stress = stressOf(piece, before, twice, book);
		const plain = piece.text.replace('+', '');
		const joins = LEANS_ON_LAST.has(plain) || LEANS_ON_NEXT.has(before);
		if (!joins || !before) release();
		if (HUMMED.test(plain)) {
			release();
			rest(SPACE);
			const said = soundsOf([...plain].map((c) => ({ c, stressed: false, at: piece.at })));
			// no vowel, but what is hummed is held like one
			const hum = said[said.length - 1];
			const sign = hum.sign.replace(/ː?$/, 'ː');
			return void out.push(...said.slice(0, -1), { ...hum, sign, vowel: true, stress: 1 });
		}
		held.push(...[...plain].map((c, k) => ({ c, stressed: k + 1 === stress, at: piece.at })));
		if (!next || !(LEANS_ON_NEXT.has(plain) || LEANS_ON_LAST.has(next))) release();
	});
	release();
	return out.some((s) => s.at >= 0) ? out : [];
}
