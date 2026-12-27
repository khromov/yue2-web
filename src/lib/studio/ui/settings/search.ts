// Finding a setting by any word on it. Every row tells the page what it says, in the language
// shown, and the words people know it by elsewhere ("cfg", "quant"), which are the same in all.

/** Small letters without their marks, so that "forstarkning" finds "Förstärkning". */
const plain = (text: string): string =>
	text
		.normalize('NFD')
		.replace(/\p{M}+/gu, '')
		.toLowerCase();

/** Whether every word of the query is somewhere in the text. An empty query matches everything. */
export function matches(query: string, text: string): boolean {
	const words = plain(query).split(/\s+/).filter(Boolean);
	if (!words.length) return true;
	const all = plain(text);
	return words.every((word) => all.includes(word));
}

export interface Findable<G extends string> {
	group: G;
	text: string;
}

/** What a query finds: a group whose own name fits is found with all that is in it. */
export function find<G extends string, R extends Findable<G>>(
	query: string,
	rows: readonly R[],
	nameOf: (group: G) => string
): Set<R> {
	const whole = new Set(rows.map((r) => r.group).filter((g) => matches(query, nameOf(g))));
	return new Set(rows.filter((r) => whole.has(r.group) || matches(query, r.text)));
}
