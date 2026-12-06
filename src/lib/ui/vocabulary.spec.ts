import { describe, expect, it } from 'vitest';
import { parseVocabulary, searchTags, segmentAt, styleTags, suggestNext } from './vocabulary';

const vocab = parseVocabulary({
	meta: { tracks: 1000, hours: 60 },
	tags: [
		{ tag: 'Instrumental', category: 'instrumental', tracks: 700, with_lyrics: 5, with: [] },
		{
			tag: 'English',
			category: 'language',
			tracks: 300,
			with_lyrics: 280,
			with: [
				{ tag: 'pop', together: 120, lift: 2 },
				{ tag: 'piano', together: 40, lift: 1.1 }
			]
		},
		{ tag: 'Russian', category: 'language', tracks: 200, with_lyrics: 190, with: [] },
		{
			tag: 'pop',
			category: 'genre',
			tracks: 250,
			with_lyrics: 200,
			with: [
				{ tag: 'synth-pop', together: 30, lift: 3 },
				{ tag: 'English', together: 120, lift: 2 }
			]
		},
		{ tag: 'synth-pop', category: 'genre', tracks: 60, with_lyrics: 50, with: [] },
		{ tag: 'piano', category: 'instrument', tracks: 400, with_lyrics: 80, with: [] },
		{ tag: 'electric piano', category: 'instrument', tracks: 50, with_lyrics: 10, with: [] },
		{ tag: 'pop', category: 'other', tracks: 3, with_lyrics: 1, with: [] }
	]
});

describe('vocabulary', () => {
	it('keeps the most used spelling per lowercase form', () => {
		expect(vocab.byLower.get('pop')?.category).toBe('genre');
		expect([...vocab.categories].sort()).toEqual([
			'genre',
			'instrument',
			'instrumental',
			'language',
			'other'
		]);
	});

	it('ranks exact, then prefix, then word prefix, most used first', () => {
		const got = searchTags(vocab, 'pi', new Set()).map((t) => t.tag);
		expect(got).toEqual(['piano', 'electric piano']);
		expect(searchTags(vocab, 'pop', new Set()).map((t) => t.tag)[0]).toBe('pop');
		expect(searchTags(vocab, 'pop', new Set(['pop'])).map((t) => t.tag)).toEqual(['synth-pop']);
	});

	it('suggests a language first, then what comes with the tags present', () => {
		expect(suggestNext(vocab, []).map((t) => t.tag)).toEqual([
			'Instrumental',
			'English',
			'Russian'
		]);
		expect(suggestNext(vocab, ['English']).map((t) => t.tag)).toEqual(['pop', 'piano']);
		// synth-pop: √30·3 ≈ 16.4 beats piano: √40·1.1 ≈ 7.0
		expect(suggestNext(vocab, ['English', 'pop']).map((t) => t.tag)).toEqual([
			'synth-pop',
			'piano'
		]);
	});

	it('finds the segment under the caret', () => {
		const s = 'English, ind, piano';
		expect(segmentAt(s, 12)).toEqual({ start: 8, end: 12, text: 'ind' });
		expect(segmentAt(s, 0)).toEqual({ start: 0, end: 7, text: 'English' });
		expect(segmentAt('English, ', 9)).toEqual({ start: 8, end: 9, text: '' });
		expect(styleTags(' English, , pop ')).toEqual(['English', 'pop']);
	});
});
