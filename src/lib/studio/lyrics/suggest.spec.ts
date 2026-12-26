import { describe, expect, it } from 'vitest';
import { splitLine } from './suggest';
import { countLine } from './syllables';

describe('splitLine', () => {
	it('parts at the punctuation', () => {
		expect(splitLine('Every name I wrote you, every word I meant')).toEqual([
			'Every name I wrote you,',
			'Every word I meant'
		]);
	});

	it('parts before a joining word in each language', () => {
		expect(splitLine('I drove across the border just to hear you understand')).toEqual([
			'I drove across the border just',
			'To hear you understand'
		]);
		expect(splitLine('jag gick längs med stranden när solen gått ner')).toEqual([
			'jag gick längs med stranden',
			'när solen gått ner'
		]);
		expect(splitLine('Ми зібралися знов — наш гуцульський стан')).toEqual([
			'Ми зібралися знов',
			'Наш гуцульський стан'
		]);
	});

	it('does not end a half on a word that leans on the next', () => {
		const [first] = splitLine('Tell them that I found the road beyond the river')!;
		expect(first).not.toMatch(/\b(?:the|that|I)$/);
	});

	it('keeps brackets whole and every syllable', () => {
		const text = 'Till the city lets us be (oh, let us be, let us be)';
		const halves = splitLine(text)!;
		expect(halves[1]).toMatch(/^\(.*\)$/);
		const all = (t: string) => countLine(t).sung + countLine(t).aside;
		expect(all(halves[0]) + all(halves[1])).toBe(all(text));
	});

	it('takes a bracket to the half its words are in, with no space before it too', () => {
		const halves = splitLine('Stay with me tonight(stay with me tonight)')!;
		expect(halves).toEqual(['Stay with me tonight', '(Stay with me tonight)']);
		expect(halves.map((t) => countLine(t).sung)).toEqual([5, 0]);
		expect(splitLine('(Stay with me tonight)stay with me tonight')).toEqual([
			'(Stay with me tonight)',
			'Stay with me tonight'
		]);
	});

	it('leaves a short line alone', () => {
		expect(splitLine('Home again')).toBeNull();
		expect(splitLine('')).toBeNull();
	});
});
