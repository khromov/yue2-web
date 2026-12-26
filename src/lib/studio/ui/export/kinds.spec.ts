import { expect, it } from 'vitest';
import { readChoices, USUAL } from './kinds';

it('takes up the last choices, and the usual one for each that makes no sense', () => {
	const last = { kind: 'stems', mix: 'mp3', stems: 'wav16', lyrics: 'chords' };
	expect(readChoices(JSON.stringify(last))).toEqual(last);
	expect(readChoices(JSON.stringify({ ...last, kind: 'video', stems: 'mp3' }))).toEqual({
		...last,
		kind: USUAL.kind,
		stems: USUAL.stems
	});
	for (const text of [null, '', 'null', '[1]', '"x"', '{'])
		expect(readChoices(text)).toEqual(USUAL);
});
