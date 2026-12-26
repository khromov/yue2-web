// A stress dictionary of a few words for the specs, packed as the real one is (stress-book.ts).

/** Words with "+" before each vowel that may be stressed; `size`: how many a block has. */
export function packBook(words: readonly string[], size = 4): Uint8Array {
	const encode = (text: string) => [...new TextEncoder().encode(text)];
	const entries = new Map(
		words.map((w) => {
			const letters = w.replaceAll('+', '');
			const vowels = letters.match(/[аеєиіїоуюя]/gi)?.length ?? 0;
			const stress = [...w.matchAll(/\+/g)].map((m, i) => m.index - i + 1);
			// what has one syllable says nothing of it
			return [letters, vowels > 1 ? stress : []] as const;
		})
	);
	const forms = [...entries]
		.map(([word, stress]) => ({ bytes: encode(word), stress }))
		.sort((a, b) => {
			const i = a.bytes.findIndex((x, k) => x !== b.bytes[k]);
			return i < 0 ? a.bytes.length - b.bytes.length : a.bytes[i] - (b.bytes[i] ?? -1);
		});
	const index: number[] = [];
	const places: number[] = [];
	const blocks: number[] = [];
	forms.forEach(({ bytes, stress }, i) => {
		let same = 0;
		if (i % size === 0) {
			index.push(bytes.length, ...bytes);
			places.push(blocks.length);
		} else {
			const last = forms[i - 1].bytes;
			while (same < last.length && last[same] === bytes[same]) same++;
		}
		blocks.push(same, bytes.length - same, ...bytes.slice(same), stress.length, ...stress);
	});
	const number = (n: number) => [...new Uint8Array(Uint32Array.of(n).buffer)];
	return Uint8Array.from([
		...encode('TVSTRESS1'),
		...[forms.length, places.length, index.length].flatMap(number),
		...index,
		...places.flatMap(number),
		...blocks
	]);
}
