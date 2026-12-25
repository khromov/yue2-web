// Help for a line that is too long to keep time: where it parts in two.

import type { Lang } from './language';
import { countLine, type SungWord } from './syllables';

/** Where the text parts between two words: closing marks stay left, opening ones go right. */
function cutBetween(line: string, left: SungWord, right: SungWord): number {
	const gap = line.slice(left.end, right.start);
	const part = gap.search(/[\s(（]|[«„]$/);
	return part < 0 ? right.start : left.end + part;
}

const list = (text: string) => new Set(text.split(/\s+/));

/** Words a second half begins with naturally. */
const OPENERS: Record<Lang, Set<string>> = {
	en: list(
		`and but or so when while where who that which because cause if till until like with for in on
		at to from under over through into as than then before after without`
	),
	sv: list(
		`och men eller så när där som att om för med på i till från under över genom medan innan
		tills utan mot efter`
	),
	uk: list(
		`і й та але або а що як коли де бо щоб якщо поки мов немов ніби з із зі в у на під над за до
		від про через без хай нехай`
	)
};

/** Words that lean on the next one: a line doesn't end on them. */
const LEANING: Record<Lang, Set<string>> = {
	en: list(
		`a an the my your his her its our their this that these those of to in on at for with from by
		into and but or so if as than when while where who i you we they he she i'm you're we're
		it's is are was were am will would can could don't no not every some`
	),
	sv: list(
		`en ett den det de min mitt mina din ditt dina sin sitt sina hans hennes vår vårt våra er i på
		av till för med från och men eller att som om när jag du vi ni han hon är var har ska kan
		vill inte ingen varje utan`
	),
	uk: list(
		`і й та а але або що як коли де в у на з із зі до від за під над про без для при не ні мій моя
		моє мої твій твоя твоє твої наш наша наше наші я ти ми ви він вона вони це цей ця ці хай`
	)
};

/**
 * A long line in two, at the place a singer would breathe: by the punctuation, before a joining
 * word, never after one that leans on the next, and as near the middle as that allows. The second
 * half begins with a capital if the line did. null for a line too short to part.
 */
export function splitLine(line: string, lang?: Lang | null): [string, string] | null {
	const { words, sung, aside, lang: language } = countLine(line, lang);
	const total = sung + aside;
	if (total < 6) return null;
	const low = (w: SungWord) => w.text.toLowerCase().replaceAll('’', "'");
	let best: { cost: number; cut: number } | null = null;
	let left = 0;
	for (let i = 0; i + 1 < words.length; i++) {
		left += words[i].syllables;
		const right = total - left;
		// A bracket stays whole, and neither half is a scrap
		if (words[i].aside && words[i + 1].aside) continue;
		if (Math.min(left, right) < Math.max(2, total / 4)) continue;
		const cut = cutBetween(line, words[i], words[i + 1]);
		const gap = line.slice(words[i].end, words[i + 1].start);
		let cost = Math.abs(left - right) / total;
		if (/[,;:.!?…–—]|\s-\s/.test(gap)) cost -= 0.5;
		else if (LEANING[language].has(low(words[i]))) cost += 0.4;
		if (/[(（]/.test(gap)) cost -= 0.3;
		if (OPENERS[language].has(low(words[i + 1]))) cost -= 0.2;
		if (!best || cost < best.cost) best = { cost, cut };
	}
	if (!best) return null;
	const first = line.slice(0, best.cut).trim();
	const second = line
		.slice(best.cut)
		.replace(/^[\s–—-]+/, '')
		.trim();
	const capital = /^\P{L}*\p{Lu}/u.test(line);
	return [first, capital ? second.replace(/\p{L}/u, (c) => c.toUpperCase()) : second];
}
