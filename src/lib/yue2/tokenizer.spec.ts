import { beforeAll, describe, expect, it } from 'vitest';
import reference from './fixtures/reference.json';
import { loadTiktoken } from './test-utils';
import { Tokenizer } from './tokenizer';

describe('Tokenizer', () => {
	let tok: Tokenizer;
	beforeAll(async () => {
		tok = new Tokenizer(await loadTiktoken());
	}, 60000);

	it('has the frozen vocabulary', () => {
		expect(tok.size).toBe(151643);
	});

	for (const [i, { text, ids }] of reference.tokenizer.entries()) {
		it(`matches tiktoken on case ${i}`, () => {
			expect(tok.encode(text)).toEqual(ids);
			expect(tok.decode(ids)).toBe(text.normalize('NFC'));
		});
	}
});
