// A licence as its authors state it: a name everybody knows, their own words where they are all
// there is, or that they say nothing. What it means is said in the reader's language beside it.

export interface Licence {
	/** named: a licence with a name; unclear: only quotes; none: its authors state none. */
	kind: 'named' | 'unclear' | 'none';
	name: string;
	/** In the authors' language, to be shown word for word. */
	quotes: string[];
	/** By its name it allows no commercial use. */
	nonCommercial: boolean;
}

/** From the text of a catalogue (yue2/models.ts, separation/catalog.ts). */
export function readLicence(text: string): Licence {
	const quotes = [...text.matchAll(/“([^”]+)”/g)].map(([, words]) => words);
	const kind = /^none stated/i.test(text) ? 'none' : quotes.length ? 'unclear' : 'named';
	return {
		kind,
		name: kind === 'named' ? text : '',
		quotes,
		nonCommercial: kind === 'named' && /\bNC\b/.test(text)
	};
}
