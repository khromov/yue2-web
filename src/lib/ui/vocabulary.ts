// The style vocabulary YuE2-RS-FTW-4.6B was trained on: every tag of its 109,250 training tracks
// met in two tracks or more, with its category, its track count and the tags it came with.
// Published by Ruach Studio as dictionary/ftw-vocabulary.json (CC BY-NC-SA 4.0); fetched at
// runtime from Hugging Face and kept in the Cache API.

import type { HFFile } from '../yue2/models';

export const VOCABULARY_FILE: HFFile = {
	repo: 'goldhub/YuE2-RS-FTW-4.6B',
	revision: '32da3a2bec7c6316cdbc43b62129171420be7c43',
	path: 'dictionary/ftw-vocabulary.json',
	size: 632832
};

export const VOCABULARY_PAGE =
	'https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B/blob/main/dictionary/FTW-VOCABULARY.md';

export interface VocabTag {
	tag: string;
	lower: string;
	category: string;
	/** Training tracks whose style line holds this tag. */
	tracks: number;
	/** Of those, tracks with sung lyrics. */
	sung: number;
	/** Tags that come with it most, with how often and how much more than chance. */
	with: { tag: string; together: number; lift: number }[];
}

export interface Vocabulary {
	tags: VocabTag[];
	byLower: Map<string, VocabTag>;
	tracks: number;
	hours: number;
	/** Categories by tag count, most first. */
	categories: string[];
	/** Score statistics: key, meter and tempo counts over the training scores. */
	sheets: { keys: Record<string, number>; meters: Record<string, number> };
}

interface RawVocabulary {
	meta: { tracks: number; hours: number };
	tags: {
		tag: string;
		category: string;
		tracks: number;
		with_lyrics?: number;
		with?: { tag: string; together: number; lift: number }[];
	}[];
	sheets?: { keys?: Record<string, number>; meters?: Record<string, number> };
}

export function parseVocabulary(raw: RawVocabulary): Vocabulary {
	if (!raw || !Array.isArray(raw.tags) || typeof raw.meta?.tracks !== 'number') {
		throw new Error('The vocabulary file is not in the expected format.');
	}
	const tags: VocabTag[] = raw.tags
		.filter((t) => t && typeof t.tag === 'string' && typeof t.tracks === 'number')
		.map((t) => ({
			tag: t.tag,
			lower: t.tag.toLowerCase(),
			category: t.category,
			tracks: t.tracks,
			sung: t.with_lyrics ?? 0,
			with: Array.isArray(t.with) ? t.with : []
		}));
	tags.sort((a, b) => b.tracks - a.tracks);
	const byLower = new Map<string, VocabTag>();
	// Several spellings can share a lowercase form ("Electronic", "electronic"): keep the most used
	for (const t of tags) if (!byLower.has(t.lower)) byLower.set(t.lower, t);
	const counts = new Map<string, number>();
	for (const t of tags) counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
	return {
		tags,
		byLower,
		tracks: raw.meta.tracks,
		hours: raw.meta.hours,
		categories: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c),
		sheets: { keys: raw.sheets?.keys ?? {}, meters: raw.sheets?.meters ?? {} }
	};
}

let loading: Promise<Vocabulary> | null = null;

/** Fetch (once per session, cached across visits) and parse the vocabulary. */
export function loadVocabulary(): Promise<Vocabulary> {
	loading ??= (async () => {
		// Not a model file: always from Hugging Face, never from a local model mirror
		const f = VOCABULARY_FILE;
		const url = `https://huggingface.co/${f.repo}/resolve/${f.revision}/${f.path}`;
		// Cache Storage can be missing or refuse (private browsing): then fetch every visit
		const cache = await (globalThis.caches?.open('yue2-vocabulary') ?? Promise.resolve(null)).catch(
			() => null
		);
		const cached = await cache?.match(url).catch(() => undefined);
		if (cached) {
			try {
				return parseVocabulary((await cached.json()) as RawVocabulary);
			} catch {
				await cache?.delete(url).catch(() => false); // a bad entry: fetch it again
			}
		}
		const res = await fetch(url);
		if (!res.ok) throw new Error(`HTTP ${res.status} fetching the vocabulary`);
		const text = await res.text();
		const vocab = parseVocabulary(JSON.parse(text) as RawVocabulary);
		// Only a body that parsed is kept (a captive portal's HTML page must not stick)
		await cache
			?.put(url, new Response(text, { headers: { 'Content-Type': 'application/json' } }))
			.catch(() => {});
		return vocab;
	})();
	loading.catch(() => (loading = null));
	return loading;
}

/** The comma-separated segment of `text` that holds position `caret`. */
export function segmentAt(
	text: string,
	caret: number
): { start: number; end: number; text: string } {
	// lastIndexOf with a negative position still looks at index 0
	const start = caret > 0 ? text.lastIndexOf(',', caret - 1) + 1 : 0;
	const next = text.indexOf(',', caret);
	const end = next < 0 ? text.length : next;
	return { start, end, text: text.slice(start, end).trim() };
}

/** The tags of a style line, as written. */
export function styleTags(style: string): string[] {
	return style
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
}

/**
 * Tags matching what is being typed: exact, then prefix of the tag, then prefix of one of its
 * words, then anywhere; most used first within each group.
 */
export function searchTags(
	v: Vocabulary,
	query: string,
	exclude: Set<string>,
	limit = 12
): VocabTag[] {
	const q = query.trim().toLowerCase();
	if (!q) return [];
	const groups: VocabTag[][] = [[], [], [], []];
	for (const t of v.tags) {
		if (exclude.has(t.lower)) continue;
		let g = -1;
		if (t.lower === q) g = 0;
		else if (t.lower.startsWith(q)) g = 1;
		else if (t.lower.split(/[\s/-]+/).some((w) => w.startsWith(q))) g = 2;
		else if (q.length >= 3 && t.lower.includes(q)) g = 3;
		if (g >= 0 && groups[g].length < limit) groups[g].push(t);
	}
	const out: VocabTag[] = [];
	const seen = new Set<string>();
	for (const g of groups) {
		for (const t of g) {
			if (seen.has(t.lower)) continue;
			seen.add(t.lower);
			out.push(t);
			if (out.length >= limit) return out;
		}
	}
	return out;
}

/**
 * What to add next. With no language yet, languages (a style line starts with one); otherwise
 * the tags that come most with the ones present, weighted by how often and how much more than
 * chance.
 */
export function suggestNext(v: Vocabulary, present: string[], limit = 10): VocabTag[] {
	const have = new Set(present.map((p) => p.toLowerCase()));
	const known = present
		.map((p) => v.byLower.get(p.toLowerCase()))
		.filter((t): t is VocabTag => !!t);
	const hasLanguage = known.some((t) => isLanguage(t.category));
	if (!hasLanguage) {
		const seen = new Set<string>();
		return v.tags
			.filter((t) => {
				if (!isLanguage(t.category) || have.has(t.lower) || seen.has(t.lower)) return false;
				seen.add(t.lower);
				return true;
			})
			.slice(0, limit);
	}
	const score = new Map<string, number>();
	for (const t of known) {
		for (const w of t.with) {
			const lower = w.tag.toLowerCase();
			if (have.has(lower)) continue;
			score.set(lower, (score.get(lower) ?? 0) + Math.sqrt(w.together) * Math.max(w.lift, 0.1));
		}
	}
	return [...score.entries()]
		.sort((a, b) => b[1] - a[1])
		.map(([lower]) => v.byLower.get(lower))
		.filter((t): t is VocabTag => !!t)
		.slice(0, limit);
}

/** A style line starts with a language, or "Instrumental" (its own one-tag category). */
export function isLanguage(category: string): boolean {
	return category === 'language' || category === 'instrumental';
}

/** The most used tags of a category (the language tab includes "Instrumental"). */
export function topByCategory(v: Vocabulary, category: string, limit = 40): VocabTag[] {
	const seen = new Set<string>();
	return v.tags
		.filter((t) => {
			const match = category === 'language' ? isLanguage(t.category) : t.category === category;
			if (!match || seen.has(t.lower)) return false;
			seen.add(t.lower);
			return true;
		})
		.slice(0, limit);
}

export function categoryLabel(category: string): string {
	return Object.hasOwn(CATEGORY_LABELS, category) ? CATEGORY_LABELS[category] : category;
}

export const CATEGORY_LABELS: Record<string, string> = {
	language: 'Language',
	instrumental: 'Instrumental',
	genre: 'Genre',
	voice: 'Voice',
	instrument: 'Instruments',
	mood: 'Mood',
	emotion: 'Emotion',
	key: 'Key',
	tempo: 'Tempo',
	sound: 'Sound',
	theme: 'Theme',
	form: 'Form',
	trigger: 'Trigger',
	other: 'Other'
};

/** Browse tabs in the order a style line is written. */
export const BROWSE_ORDER = [
	'language',
	'genre',
	'voice',
	'instrument',
	'mood',
	'emotion',
	'key',
	'tempo',
	'sound',
	'theme',
	'form',
	'trigger',
	'other'
];

export const formatCount = (n: number) => n.toLocaleString('en-US');
