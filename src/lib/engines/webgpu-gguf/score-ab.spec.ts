// validate.ts scoreAB (the score stage with guessed tokens and with a forward a token) on the
// mock engine: its counts of forwards and guesses (its timings need a GPU). It is also the mock
// engine's arForwardEach under the real pipeline: the same score either way.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Selection } from '../../yue2/pipeline';
import { setSourceOpener } from '../../yue2/storage';
import { loadTiktoken } from '../../yue2/test-utils';
import { createBackend } from '../mock/engine';
import { scoreAB } from './validate';

const sel: Selection = { engine: 'mock', model: 'ftw-4.6b', weights: 'mock', decoder: 'map-vae' };

describe('scoreAB', () => {
	beforeAll(async () => {
		// the tokenizer from the tests' copy (the mock engine and the session open it like a model)
		const bytes = new TextEncoder().encode(await loadTiktoken());
		setSourceOpener(async (url) => ({
			url,
			size: bytes.length,
			read: async (offset, length) => bytes.subarray(offset, offset + length),
			blob: async () => null
		}));
	}, 60000);
	afterAll(() => setSourceOpener(null));

	it('writes the score both ways and counts the forwards and the guesses', async () => {
		const b = await createBackend();
		const lines: string[] = [];
		const whole = (
			await scoreAB(b, sel, (s) => lines.push(s), { fast: true, seeds: [5], rounds: 1 })
		).seed5;
		expect(whole.sameScore).toBe(true);
		expect(whole.firstDifference).toBe(-1);
		expect(whole.guess.tokens).toBe(whole.plain.tokens);
		expect(whole.guess.truncated).toBe(false);
		// a forward a token and the end token's, against fewer that read more
		expect(whole.plain.forwards).toBe(whole.plain.tokens + 1);
		expect(whole.guess.forwards).toBeLessThan(whole.plain.forwards);
		expect(whole.guess.right).toBeGreaterThan(0);
		expect(whole.guess.right).toBeLessThanOrEqual(whole.guess.guessed);
		// every forward but the last reads a token and its guesses; the last, the end token
		expect(whole.guess.rows).toBe(whole.guess.forwards + whole.guess.guessed);
		expect(whole.guess.tokens).toBe(whole.guess.forwards - 1 + whole.guess.right);
		expect(lines.join('\n')).toContain('the same score');

		// cut short: the budget's last token shares the last forward with the end token
		const cut = (
			await scoreAB(b, sel, () => {}, { fast: true, seeds: [5], rounds: 1, maxTokens: 40 })
		).seed5;
		expect(cut.sameScore).toBe(true);
		expect([cut.guess.tokens, cut.guess.truncated]).toEqual([40, true]);
		expect(cut.plain.forwards).toBe(41);
		expect(cut.guess.rows).toBe(cut.guess.forwards + cut.guess.guessed + 1);
		expect(cut.guess.tokens).toBe(cut.guess.forwards + cut.guess.right);

		// exact mode: nothing is guessed either way
		const exact = (
			await scoreAB(b, sel, () => {}, { fast: false, seeds: [5], rounds: 1, maxTokens: 40 })
		).seed5;
		expect(exact.guess.forwards).toBe(41);
		expect(exact.guess.guessed).toBe(0);

		// nor on a device whose engine says no
		Object.defineProperty(b, 'guesses', { value: false });
		const no = (
			await scoreAB(b, sel, () => {}, { fast: true, seeds: [5], rounds: 1, maxTokens: 40 })
		).seed5;
		expect(no.guess.forwards).toBe(41);
		expect(no.guess.guessed).toBe(0);
	}, 60000);
});
