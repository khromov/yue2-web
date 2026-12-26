import { describe, expect, it } from 'vitest';
import { section } from '../../audio/test-project';
import { chordLines, lyricsText } from './lyrics-text';

const FOUR = { beats: 4, unit: 4 } as const;
const c = (chord: string, beats = 4) => ({ chord, beats });
const p = {
	meter: FOUR,
	sections: [
		section(2, { kind: 'intro', chords: [c('Am'), c('F')] }),
		section(5, {
			chords: [c('Am'), c('C', 2), c('G', 2), c('F', 8), c('', 4)],
			lyrics: '\nFirst line  \nSecond line\n\n'
		}),
		section(1, { kind: 'chorus', lyrics: 'Refrain' })
	]
};
const names = ['Intro', 'Verse', 'Chorus'];

describe('lyricsText', () => {
	it('has nothing but the words when only they are wanted', () => {
		expect(lyricsText(p, 'words', names, ['Title'])).toBe('First line\nSecond line\n\nRefrain\n');
	});

	it('has every section by its name, those without words too', () => {
		expect(lyricsText(p, 'sections', names, ['Title'])).toBe(
			'Title\n\n[Intro]\n\n[Verse]\nFirst line\nSecond line\n\n[Chorus]\nRefrain\n'
		);
	});

	it('has the chords over the words, four bars a line', () => {
		expect(lyricsText(p, 'chords', names, ['Title', 'Am'])).toBe(
			[
				'Title\nAm',
				'[Intro]\n| Am | F |',
				'[Verse]\n| Am | C G | F | F |\n| – |\nFirst line\nSecond line',
				'[Chorus]\nRefrain\n'
			].join('\n\n')
		);
	});

	it('cuts chords that are longer than their section', () => {
		expect(chordLines(section(1, { chords: [c('C', 3), c('G', 9)] }), FOUR)).toEqual(['| C G |']);
	});
});
