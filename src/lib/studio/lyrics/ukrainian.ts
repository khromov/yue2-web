// How many syllables a Ukrainian word is sung with: one for every vowel letter, always. A word with
// none (в, з, й, ж, б) is sung with its neighbour and is no syllable of its own.

/** Read letter by letter although they have a vowel: се-ше-а. */
export const SPELLED: ReadonlyMap<string, number> = new Map([
	['сша', 3],
	['зсу', 3],
	['унр', 3],
	['оон', 3],
	['єс', 2]
]);

/** Hummed and hissed: a beat, though no vowel is written. */
export const HUMMED = /^(?:[хг]?м+|м+[гх]м+|ш+|т+с+|ц+с*|б?р+)$/;

/**
 * Syllables of one Cyrillic word, lower case, stress marks off. `capitals`: it was written in them.
 * Also counts the vowels Russian has besides, and the Latin letters that look the same: they get
 * typed by accident (i for і).
 */
export function ukrainianWord(w: string, capitals = false): number {
	const spelled = capitals && SPELLED.get(w);
	if (spelled) return spelled;
	const vowels = w.match(/[аеєиіїоуюяыэёѐѝaeiouy]/g)?.length ?? 0;
	if (vowels) return vowels;
	if (HUMMED.test(w)) return 1;
	// ДНК, ЛГБТ
	return capitals && w.length > 1 ? w.length : 0;
}
