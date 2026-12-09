// "Search for inspiration": whole songs (style line, lyrics, length) to start from. Several hundred
// of them, in English, Ukrainian and Swedish across every genre, written for this app by language
// models and checked by tools/inspiration/validate.py. The list is about a megabyte of lyrics, so
// it loads on demand as its own chunk.

import { translate } from '../i18n/i18n.svelte';
import type { Locale } from '../i18n/locales';

export interface Song {
	/** Unique in the list: the language and a slug of the title. */
	id: string;
	title: string;
	/** The language tag the style line starts with (English, Ukrainian…), or Instrumental. */
	language: string;
	/** The main genre, one of a fixed list (Pop, Jazz, World Fusion…). */
	genre: string;
	/** A short label of the song's own style: "Jazz fusion × samba". */
	subgenre: string;
	style: string;
	lyrics: string;
	/** Seconds. */
	duration: number;
}

/**
 * The languages of the list, in the order the filter offers them. Fixed here so the filter shows
 * them before the songs load; inspiration.spec.ts keeps it in step with the data.
 */
export const SONG_LANGUAGES = [
	'English',
	'Ukrainian',
	'Swedish',
	'French',
	'Japanese',
	'Instrumental'
] as const;

const LANGUAGE_CODES: Record<string, string> = {
	English: 'en',
	Ukrainian: 'uk',
	Swedish: 'sv',
	French: 'fr',
	Japanese: 'ja'
};

/** The BCP 47 code of a song language, for a lang attribute; undefined for Instrumental. */
export function languageCode(language: string): string | undefined {
	return LANGUAGE_CODES[language];
}

const displayNames = new Map<string, Intl.DisplayNames>();

/** A song language in the UI language, capitalised for a menu: "Svenska", "Шведська". */
export function languageName(language: string, loc: Locale): string {
	if (language === 'Instrumental') return translate(loc, 'category.instrumental');
	const code = LANGUAGE_CODES[language];
	if (!code) return language;
	let names = displayNames.get(loc);
	if (!names) displayNames.set(loc, (names = new Intl.DisplayNames([loc], { type: 'language' })));
	const name = names.of(code);
	return name ? name.charAt(0).toLocaleUpperCase(loc) + name.slice(1) : language;
}

/**
 * Text as search compares it: lowercase, without accents (å → a, é → e, й → и), one apostrophe
 * (’ and the Ukrainian ʼ are '), and hyphens and dashes as spaces ("lo-fi" is "lo fi"). Each
 * character folds on its own, which highlight() relies on.
 */
export function fold(text: string): string {
	return text
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[’‘ʼ`′]/g, "'")
		.replace(/[-‐‑‒–—]/g, ' ');
}

interface Indexed {
	song: Song;
	title: string;
	/** Genre and subgenre. */
	tags: string;
	/** The language's names in every UI language. */
	languages: string;
	/** The style line without its language. */
	style: string;
	lyrics: string;
}

export interface SongIndex {
	songs: Song[];
	entries: Indexed[];
	/** Song positions in browsing order: the genres taken in turn, so any slice shows all kinds. */
	browse: number[];
}

const UI_LOCALES: Locale[] = ['en', 'sv', 'uk'];

export function indexSongs(songs: Song[]): SongIndex {
	const entries = songs.map((song) => ({
		song,
		title: fold(song.title),
		tags: fold(`${song.genre} · ${song.subgenre}`),
		languages: fold(
			[song.language, ...UI_LOCALES.map((l) => languageName(song.language, l))].join(' · ')
		),
		style: fold(song.style.split(',').slice(1).join(',')),
		lyrics: fold(song.lyrics.replace(/^\[[^\]]*\]$/gm, ''))
	}));
	// Deal the songs out genre by genre, each genre in its own order
	const byGenre = new Map<string, number[]>();
	songs.forEach((s, i) => {
		const list = byGenre.get(s.genre);
		if (list) list.push(i);
		else byGenre.set(s.genre, [i]);
	});
	const queues = [...byGenre.values()];
	const browse: number[] = [];
	for (let round = 0; browse.length < songs.length; round++) {
		for (const q of queues) if (round < q.length) browse.push(q[round]);
	}
	return { songs, entries, browse };
}

/**
 * The words of a query, folded; spaces and punctuation between them are dropped. A hyphenated
 * word stays one, as a phrase: "lo-fi" is "lo fi", not "lo" and "fi" anywhere.
 */
export function queryWords(query: string): string[] {
	return query
		.split(/[^\p{L}\p{M}\p{N}#&'’‘ʼ`′\-‐‑‒–—]+/u)
		.map((w) =>
			fold(w)
				.replace(/^[\s']+|[\s']+$/g, '')
				.replace(/\s+/g, ' ')
		)
		.filter(Boolean);
}

const WORD_CHAR = /[\p{L}\p{N}]/u;
/** Scripts written without spaces between words: there a match anywhere starts a word. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** 2 if `word` starts a word of `text`, 1 if it is inside one, 0 if it is absent. */
function hit(text: string, word: string): number {
	let i = text.indexOf(word);
	if (i < 0) return 0;
	if (UNSPACED.test(word)) return 2;
	for (; i >= 0; i = text.indexOf(word, i + 1)) {
		if (i === 0 || !WORD_CHAR.test(text[i - 1])) return 2;
	}
	return 1;
}

// How much a word found in each field counts: [inside a word, at the start of one]. Inside a
// word counts only where it means something ("pop" in "Synthpop"); elsewhere it finds noise
// ("rain" in "Ukrainian", "train", "brain").
const WEIGHTS = {
	title: [6, 12],
	tags: [4, 8],
	languages: [0, 8],
	style: [0, 5],
	lyrics: [0, 2]
} as const;
const FIELDS = ['title', 'tags', 'languages', 'style', 'lyrics'] as const;

function score(e: Indexed, words: string[], phrase: string): number {
	let total = 0;
	for (const w of words) {
		let best = 0;
		for (const field of FIELDS) {
			const h = hit(e[field], w);
			if (h) best = Math.max(best, WEIGHTS[field][h - 1]);
		}
		// every word has to be somewhere
		if (!best) return 0;
		total += best;
	}
	if (phrase && e.title.startsWith(phrase)) total += 10;
	// Several words found together in the genre or the style line: "C minor", "jazz fusion"
	if (phrase.includes(' ') && (e.tags.includes(phrase) || e.style.includes(phrase))) total += 10;
	return total;
}

export interface SearchResult {
	/** Songs matching in all, before the limit. */
	total: number;
	songs: Song[];
}

/**
 * Songs for a query in a language (null: every language), best first. An empty query lists them
 * in browsing order.
 */
export function searchSongs(
	index: SongIndex,
	query: string,
	language: string | null,
	limit: number
): SearchResult {
	const inLanguage = (s: Song) => !language || s.language === language;
	const words = queryWords(query);
	// Only punctuation: nothing to look for, so nothing found
	if (!words.length && query.trim()) return { total: 0, songs: [] };
	if (!words.length) {
		const order = index.browse.filter((i) => inLanguage(index.songs[i]));
		return { total: order.length, songs: order.slice(0, limit).map((i) => index.songs[i]) };
	}
	const phrase = words.join(' ');
	const scored: { song: Song; score: number; i: number }[] = [];
	index.entries.forEach((e, i) => {
		if (!inLanguage(e.song)) return;
		const s = score(e, words, phrase);
		if (s) scored.push({ song: e.song, score: s, i });
	});
	scored.sort((a, b) => b.score - a.score || a.i - b.i);
	return { total: scored.length, songs: scored.slice(0, limit).map((r) => r.song) };
}

/** `text` cut into runs, `hit` where a query word matches (compared folded, shown as written). */
export function highlight(text: string, words: string[]): { text: string; hit: boolean }[] {
	// Fold character by character so every folded position maps back to the original text
	// Composed, so an accent stays with its letter
	const chars = [...text.normalize('NFC')];
	let folded = '';
	const from: number[] = [];
	chars.forEach((c, i) => {
		const f = fold(c);
		folded += f;
		for (let k = 0; k < f.length; k++) from.push(i);
	});
	const marked = new Array<boolean>(chars.length).fill(false);
	for (const w of words) {
		for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + 1)) {
			for (let k = i; k < i + w.length; k++) marked[from[k]] = true;
		}
	}
	const runs: { text: string; hit: boolean }[] = [];
	chars.forEach((c, i) => {
		const last = runs[runs.length - 1];
		if (last && last.hit === marked[i]) last.text += c;
		else runs.push({ text: c, hit: marked[i] });
	});
	return runs;
}

let loading: Promise<SongIndex> | null = null;

/** The song list, indexed for search; loaded once, on first use. */
export function loadSongs(): Promise<SongIndex> {
	if (!loading) {
		const p = import('./inspiration-songs.json').then((m) => indexSongs(m.default as Song[]));
		// A failed load (offline before the chunk was cached) is tried again next time
		p.catch(() => {
			if (loading === p) loading = null;
		});
		loading = p;
	}
	return loading;
}
