import { describe, expect, it } from 'vitest';
import { FRAME_RATE } from '../../yue2/constants';
import {
	chordRow,
	durationOf,
	forScore,
	hasWords,
	lengthFor,
	lyricsText,
	strengthSpans,
	styleLine
} from './request';
import { testSection } from './test-tools';

describe('the words', () => {
	it('has a tag for every section, with its lines or alone', () => {
		const text = lyricsText([
			testSection('intro', 1),
			testSection('verse', 1, { lyrics: '  one \n\n[Verse 2]\n two\n' }),
			testSection('lead', 1, { lyrics: 'never sung' }),
			testSection('pre-chorus', 1, { lyrics: 'three (oh)' })
		]);
		expect(text).toBe(
			'[Intro]\n\n[Verse]\none\ntwo\n\n[Instrumental Break]\n\n[Pre-Chorus]\nthree (oh)\n'
		);
	});
});

it('counts a tag by itself as no words', () => {
	const section = (lyrics: string) => testSection('verse', 1, { lyrics });
	expect(
		['[Instrumental]', '[Verse 2] [soft]\n\n', ' ', ''].map((l) => hasWords(section(l)))
	).toEqual([false, false, false, false]);
	expect(hasWords(section('[Verse]\nla'))).toBe(true);
	expect(hasWords(testSection('lead', 1, { lyrics: 'la' }))).toBe(false);
	expect(forScore(section('[Instrumental]')).lyrics).toBe('');
	const sung = section('[Verse]\nla');
	expect(forScore(sung)).toBe(sung);
});

describe('the style line', () => {
	it('starts with Instrumental where nothing is sung and ends with the tempo of the project', () => {
		expect(styleLine('folk, 84 BPM, cello', 96, true)).toBe('Instrumental, folk, cello, 96 BPM');
		expect(styleLine('', 70, true)).toBe('Instrumental, 70 BPM');
	});

	it('does not call a song with words instrumental, whatever the person wrote', () => {
		expect(styleLine('instrumental , folk,, warm male vocal', 100.4, false)).toBe(
			'folk, warm male vocal, 100 BPM'
		);
	});
});

describe('the length', () => {
	it('lets the model end after the bars and not before', () => {
		const { floor, budget } = lengthFor(48, 100);
		expect(floor / FRAME_RATE).toBeGreaterThanOrEqual(28.8);
		expect(floor / FRAME_RATE).toBeLessThan(29);
		expect((budget - floor) / FRAME_RATE).toBeGreaterThan(1.5);
	});

	it('asks for exactly the frames it means', () => {
		const wrong = Array.from({ length: 12000 }, (_, n) => n).filter(
			(n) => Math.floor(durationOf(n) * FRAME_RATE) !== n
		);
		expect(wrong).toEqual([]);
	});
});

describe('the strength over time', () => {
	const song = { style: 2, lyrics: 1.5 };
	const own = { style: 3, lyrics: 2 };

	it('has an entry for each change only', () => {
		const spans = strengthSpans([song, { ...song }, own, own, song], [1, 60, 120, 180, 240]);
		const words = strengthSpans([song, { style: 2, lyrics: 3 }], [0, 60]);
		expect(words).toHaveLength(2);
		expect(spans).toEqual([
			{ from: 0, cfgScale: 2, cfgLyrics: 1.5 },
			{ from: 120, cfgScale: 3, cfgLyrics: 2 },
			{ from: 240, cfgScale: 2, cfgLyrics: 1.5 }
		]);
	});

	it('never has two at one frame, which the engine refuses', () => {
		const spans = strengthSpans([song, own, song], [0, 0, 90]);
		expect(spans.map((s) => s.from)).toEqual([0, 90]);
		expect(spans[0].cfgScale).toBe(3);
	});
});

it('gives every section its bars of chords, too few or too many', () => {
	const row = chordRow(
		[
			testSection('verse', 2, { chords: [{ chord: 'C', beats: 4 }] }),
			testSection('verse', 1, { chords: [{ chord: 'F', beats: 9 }] })
		],
		{ beats: 4, unit: 4 }
	);
	expect(row).toEqual([
		{ chord: 'C', beats: 4 },
		{ chord: '', beats: 4 },
		{ chord: 'F', beats: 4 }
	]);
});
