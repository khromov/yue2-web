import { expect, it } from 'vitest';
import { othersThan, withTag } from './style-line';

it('leaves out the tag that is being typed', () => {
	expect(othersThan('English, pop, dr', 13)).toEqual(['English', 'pop']);
	expect(othersThan('English, pop,', 0)).toEqual(['pop']);
	expect(othersThan('', 0)).toEqual([]);
});

it('puts a tag where the caret is', () => {
	expect(withTag('', 0, 'English')).toEqual({ line: 'English, ', at: 9 });
	expect(withTag('English, po', 11, 'pop')).toEqual({ line: 'English, pop, ', at: 14 });
	expect(withTag('English, po, drums', 10, 'pop')).toEqual({
		line: 'English, pop, drums',
		at: 12
	});
});
