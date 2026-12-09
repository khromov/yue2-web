import { describe, expect, it } from 'vitest';
import songsData from './inspiration-songs.json';
import {
	SONG_LANGUAGES,
	fold,
	highlight,
	indexSongs,
	languageName,
	queryWords,
	searchSongs,
	type Song
} from './inspiration';

const SONGS = songsData as Song[];
const SECTION = /^\[(Intro|Verse|Pre-Chorus|Chorus|Bridge|Interlude|Instrumental|Outro)\]$/;

function song(over: Partial<Song>): Song {
	return {
		id: over.title ?? 'x',
		title: 'Untitled',
		language: 'English',
		genre: 'Pop',
		subgenre: 'Pop',
		style: 'English, pop, female vocal, piano, happy, C major, 120 BPM',
		lyrics: '[Verse]\nla la la\n',
		duration: 240,
		...over
	};
}

describe('the song list', () => {
	it('has hundreds of songs, each one complete', () => {
		expect(SONGS.length).toBeGreaterThan(200);
		for (const s of SONGS) {
			expect(s.title.trim(), s.id).not.toBe('');
			expect(s.subgenre.trim(), s.id).not.toBe('');
			// the style line starts with the language the filter offers
			expect(s.style.split(',')[0], s.id).toBe(s.language);
			expect(s.duration, s.id).toBeGreaterThanOrEqual(10);
			expect(s.duration, s.id).toBeLessThanOrEqual(480);
			for (const line of s.lyrics.split('\n')) {
				// a bracket only ever opens a section tag the model knows
				if (line.includes('[')) expect(line, s.id).toMatch(SECTION);
			}
		}
	});

	it('gives every song its own id', () => {
		expect(new Set(SONGS.map((s) => s.id)).size).toBe(SONGS.length);
	});

	it('names exactly the languages the filter offers', () => {
		expect(new Set(SONGS.map((s) => s.language))).toEqual(new Set(SONG_LANGUAGES));
	});

	it('runs the new songs to three and a half minutes or more', () => {
		const long = SONGS.filter((s) => s.duration >= 210);
		// all but the six short originals
		expect(long.length).toBeGreaterThanOrEqual(SONGS.length - 6);
	});
});

describe('languageName', () => {
	it('names a song language in the UI language, capitalised', () => {
		expect(languageName('Swedish', 'en')).toBe('Swedish');
		expect(languageName('Swedish', 'sv')).toBe('Svenska');
		expect(languageName('Ukrainian', 'uk')).toBe('Українська');
		expect(languageName('English', 'uk')).toBe('Англійська');
		expect(languageName('Instrumental', 'sv')).toBe('Instrumental');
		expect(languageName('Klingon', 'en')).toBe('Klingon');
	});
});

describe('queryWords and fold', () => {
	it('folds case and accents, splits on spaces, hyphens and punctuation', () => {
		expect(fold('Blå Skymning')).toBe('bla skymning');
		expect(queryWords('  Lo-fi, JAZZ × samba ')).toEqual(['lo fi', 'jazz', 'samba']);
		expect(queryWords('Hip–Hop -pop')).toEqual(['hip hop', 'pop']);
		expect(queryWords('бʼється storm’s')).toEqual(["б'ється", "storm's"]);
		expect(queryWords('???')).toEqual([]);
		expect(queryWords('R&B')).toEqual(['r&b']);
		expect(queryWords('Їжак')).toEqual(['іжак']);
		expect(queryWords(' , ')).toEqual([]);
	});
});

describe('searchSongs', () => {
	const list = [
		song({ title: 'Rain on the Roof', genre: 'Folk', subgenre: 'Indie folk' }),
		song({ title: 'Samba of the Rain', genre: 'Jazz', subgenre: 'Jazz fusion × samba' }),
		song({
			title: 'Ljus i Mörkret',
			language: 'Swedish',
			style: 'Swedish, pop, female vocal, piano, happy, C major, 120 BPM',
			genre: 'Pop'
		}),
		song({ title: 'Quiet', genre: 'Folk', lyrics: '[Verse]\nthe rain keeps falling\n' }),
		song({ title: 'Brainstorm', genre: 'Pop' })
	];
	const index = indexSongs(list);
	const titles = (q: string, lang: string | null = null, limit = 10) =>
		searchSongs(index, q, lang, limit).songs.map((s) => s.title);

	it('ranks a title over a word in the lyrics, and a word start over the inside of a word', () => {
		expect(titles('rain')).toEqual([
			'Rain on the Roof',
			'Samba of the Rain',
			'Brainstorm',
			'Quiet'
		]);
	});

	it('matches inside a word only in titles and genres, not in languages, styles or lyrics', () => {
		const other = indexSongs([
			song({
				title: 'Вечір',
				language: 'Ukrainian',
				genre: 'Jazz',
				subgenre: 'Cool jazz',
				style: 'Ukrainian, jazz, male vocal, piano, calm, C major, 90 BPM',
				lyrics: '[Verse]\ntrain of thought\n'
			}),
			song({ title: 'Synthpop Heart', subgenre: 'Synthpop' })
		]);
		expect(searchSongs(other, 'rain', null, 10).total).toBe(0);
		expect(searchSongs(other, 'pop', null, 10).songs.map((s) => s.title)).toEqual([
			'Synthpop Heart'
		]);
		expect(searchSongs(other, 'ukr', null, 10).songs.map((s) => s.title)).toEqual(['Вечір']);
	});

	it('takes a hyphenated word as a phrase, apostrophes as one, and CJK words anywhere', () => {
		const other = indexSongs([
			song({ title: 'Late Night Notes', subgenre: 'Lo-fi hip hop' }),
			song({ title: 'Whistle Blows at Five', subgenre: 'Western swing' }),
			song({
				title: 'Удома',
				language: 'Ukrainian',
				genre: 'Folk',
				subgenre: 'Folk',
				style: 'Ukrainian, folk, male vocal, violin, calm, C major, 90 BPM',
				lyrics: "[Verse]\nсерце б'ється\n"
			}),
			song({
				title: '未来をつかめ',
				language: 'Japanese',
				genre: 'Jazz',
				subgenre: 'J-pop',
				style: 'Japanese, j-pop, female vocal, piano, happy, C major, 170 BPM',
				lyrics: '[Verse]\n朝の光が窓をたたく\n'
			})
		]);
		const find = (q: string) => searchSongs(other, q, null, 10).songs.map((s) => s.title);
		expect(find('lo-fi')).toEqual(['Late Night Notes']);
		expect(find('lofi hip-hop')).toEqual([]);
		expect(find('j-pop')).toEqual(['未来をつかめ']);
		expect(find('光')).toEqual(['未来をつかめ']);
		expect(find('бʼється')).toEqual(['Удома']);
		expect(searchSongs(other, '???', null, 10).total).toBe(0);
		expect(searchSongs(other, '  ', null, 10).total).toBe(4);
	});

	it('needs every word somewhere in the song', () => {
		expect(titles('rain samba')).toEqual(['Samba of the Rain']);
		expect(titles('rain metal')).toEqual([]);
	});

	it('finds genres, subgenres and languages, in any UI language', () => {
		expect(titles('jazz fusion')).toEqual(['Samba of the Rain']);
		expect(titles('svenska')).toEqual(['Ljus i Mörkret']);
		expect(titles('шведська')).toEqual(['Ljus i Mörkret']);
		expect(titles('morkret')).toEqual(['Ljus i Mörkret']);
	});

	it('filters by language, with or without a query', () => {
		expect(titles('', 'Swedish')).toEqual(['Ljus i Mörkret']);
		expect(titles('rain', 'Swedish')).toEqual([]);
		expect(searchSongs(index, '', 'English', 10).total).toBe(4);
	});

	it('browses an empty query genre by genre, and counts past the limit', () => {
		// Folk, Jazz, Pop in turn, then the second Folk and the second Pop
		expect(titles('')).toEqual([
			'Rain on the Roof',
			'Samba of the Rain',
			'Ljus i Mörkret',
			'Quiet',
			'Brainstorm'
		]);
		const r = searchSongs(index, '', null, 2);
		expect(r.total).toBe(5);
		expect(r.songs).toHaveLength(2);
	});

	it('searches the real list: a genre word finds songs of that genre first', () => {
		const real = indexSongs(SONGS);
		const r = searchSongs(real, 'metal', null, 5);
		expect(r.total).toBeGreaterThan(5);
		for (const s of r.songs) expect(`${s.genre} ${s.subgenre} ${s.title}`).toMatch(/metal/i);
		// hyphenated genres find their own songs first, not words that start with "lo" or "j"
		const lofi = searchSongs(real, 'lo-fi', null, 5).songs;
		for (const s of lofi) expect(`${s.subgenre} ${s.style}`).toMatch(/lo-fi/i);
		expect(searchSongs(real, 'j-pop', null, 1).songs[0].title).toBe('未来をつかめ');
		// several words found together in the style line beat titles that start with one of them
		for (const s of searchSongs(real, 'C minor', null, 5).songs) expect(s.style).toMatch(/C minor/);
		const uk = searchSongs(real, '', 'Ukrainian', 1000);
		expect(uk.total).toBeGreaterThanOrEqual(20);
		expect(uk.songs.every((s) => s.language === 'Ukrainian')).toBe(true);
	});
});

describe('highlight', () => {
	it('marks every match, compared folded, shown as written', () => {
		expect(highlight('Blå Blåbär', ['bla'])).toEqual([
			{ text: 'Blå', hit: true },
			{ text: ' ', hit: false },
			{ text: 'Blå', hit: true },
			{ text: 'bär', hit: false }
		]);
		expect(highlight('Rain', [])).toEqual([{ text: 'Rain', hit: false }]);
		// a decomposed accent stays with its letter
		expect(highlight('Bla\u030a', ['bla'])).toEqual([{ text: 'Blå', hit: true }]);
		expect(highlight('Lo-Fi Love', ['lo fi'])).toEqual([
			{ text: 'Lo-Fi', hit: true },
			{ text: ' Love', hit: false }
		]);
		expect(highlight('Rain on the Roof', ['r', 'oo'])).toEqual([
			{ text: 'R', hit: true },
			{ text: 'ain on the ', hit: false },
			{ text: 'Roo', hit: true },
			{ text: 'f', hit: false }
		]);
	});
});
