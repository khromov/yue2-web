// The guesser of the score stage: the Blood port's tests (blood/core/guess_tests.blood).

import { describe, expect, it } from 'vitest';
import { EACH_MOST, Guesser } from './guess';

function guessAfter(text: number[], most: number): number[] {
	const out = new Int32Array(most).fill(-1);
	const n = new Guesser().guess(text, out, most);
	return Array.from(out.subarray(0, n));
}

describe('Guesser.guess', () => {
	it('goes on as the text did the last time', () => {
		// after 1 2 came 3, and later 5
		expect(guessAfter([1, 2, 3, 4, 1, 2, 5, 6, 7, 1, 2], 7)).toEqual([5, 6]);
		// the longer repetition wins over the later one
		expect(guessAfter([9, 1, 2, 3, 4, 8, 1, 2, 7, 6, 9, 1, 2], 7)).toEqual([3, 4, 8]);
		// as long as the repetition, and no longer than there is room for
		expect(guessAfter([1, 2, 3, 4, 5, 6, 1, 2, 3, 4], 7)).toEqual([5, 6, 1, 2]);
		expect(guessAfter([1, 2, 3, 4, 5, 6, 1, 2, 3, 4], 3)).toEqual([5, 6, 1]);
		// one token back is no reason to guess, nor is a text without repetition
		expect(guessAfter([1, 2, 3, 1], 7)).toEqual([]);
		expect(guessAfter([1, 2, 3], 7)).toEqual([]);
		expect(guessAfter([], 7)).toEqual([]);
		expect(guessAfter([4], 7)).toEqual([]);
		expect(guessAfter([1, 1, 1], 0)).toEqual([]);
	});

	it('goes round when it is longer than the period of the text', () => {
		expect(guessAfter([1, 1, 1, 1], 7)).toEqual([1, 1, 1]);
		const twos = Array.from({ length: 20 }, (_, i) => i % 2);
		expect(guessAfter(twos, 7)).toEqual([0, 1, 0, 1, 0, 1, 0]);
		const threes = Array.from({ length: 20 }, (_, i) => i % 3);
		expect(guessAfter(threes, 7)).toEqual([2, 0, 1, 2, 0, 1, 2]);
	});

	it('is what the simple search finds', () => {
		for (const seed of [0, 1, 7, 1234567]) {
			let x = seed + 1;
			for (let round = 0; round < 300; round++) {
				// few kinds of token, so that everything repeats
				const kinds = 2 + (round % 5);
				const text: number[] = [];
				for (let k = 0; k < round % 60; k++) {
					x = (x * 48271) % 2147483647;
					text.push(x % kinds);
				}
				const n = text.length;
				const want: number[] = [];
				for (let m = Math.min(12, n); m >= 2 && want.length === 0; m--)
					for (let i = n - m - 1; i >= 0 && want.length === 0; i--) {
						if (!text.slice(i, i + m).every((v, k) => v === text[n - m + k])) continue;
						const long = [...text];
						for (let k = 0; k < Math.min(m, 7); k++) {
							want.push(long[i + m + k]);
							long.push(long[i + m + k]);
						}
					}
				expect(guessAfter(text, 7), `seed ${seed}, round ${round}`).toEqual(want);
			}
		}
	});

	it('writes where it is told to, and leaves the rest alone', () => {
		const out = new Int32Array(8).fill(-1);
		const n = new Guesser().guess([1, 2, 3, 4, 5, 6, 1, 2, 3, 4], out, EACH_MOST - 1, 1);
		expect(n).toBe(3);
		expect(Array.from(out)).toEqual([-1, 5, 6, 1, -1, -1, -1, -1]);
		// past the end of the text it goes on with itself, from where it was told to write
		out.fill(-1);
		expect(new Guesser().guess([0, 1, 0, 1, 0, 1], out, 5, 2)).toBe(4);
		// never past the end of what it writes to
		expect(new Guesser().guess([1, 2, 3, 4, 1, 2, 3, 4], new Int32Array(4), 4, 1)).toBe(3);
		expect(Array.from(out)).toEqual([-1, -1, 0, 1, 0, 1, -1, -1]);
	});

	it('reads a long text, looking back only so far', () => {
		const text = Array.from({ length: 3000 }, (_, i) => (i * i) % 17);
		const out = new Int32Array(7);
		const g = new Guesser();
		const n = g.guess(text, out, 7);
		g.learn(n, 1, 2);
		expect(n).toBeGreaterThan(0);
		// a repetition further back than the look-back is not found
		const far = [1, 2, ...Array.from({ length: 8200 }, (_, i) => 10 + (i % 4000)), 1, 2];
		expect(guessAfter(far, 7)).toEqual([]);
		const near = [1, 2, ...Array.from({ length: 4000 }, (_, i) => 10 + i), 1, 2];
		expect(guessAfter(near, 3)).toEqual([10, 11]);
	});
});

describe('Guesser.learn', () => {
	it('stops guessing for a while when it does not pay, and longer each time', () => {
		const text = [1, 2, 3, 1, 2];
		const out = new Int32Array(7);
		const g = new Guesser();
		let wasted = 0;
		let forwards = 0;
		// every guess is wrong
		for (let i = 0; i < 2000; i++) {
			const n = g.guess(text, out, 7);
			g.learn(n, 0, 1);
			wasted += n;
			forwards++;
		}
		expect(wasted).toBeGreaterThan(0);
		expect(wasted).toBeLessThan(forwards / 8);
		// a right guess wins the trust back
		const h = new Guesser();
		for (let i = 0; i < 9; i++) h.learn(2, 0, 1);
		expect(h.guess(text, out, 7)).toBe(0);
		h.learn(0, 0, 15);
		expect(h.guess(text, out, 7)).toBe(0);
		h.learn(0, 0, 1);
		expect(h.guess(text, out, 7)).toBe(2);
		h.learn(2, 2, 3);
		for (let i = 0; i < 12; i++) h.learn(2, 0, 1);
		expect(h.resting).toBe(16);
	});

	it('does not keep the rests short for a guess with one right token in seven', () => {
		const g = new Guesser();
		let tokens = 0;
		let rows = 0;
		while (tokens < 20000) {
			if (g.resting > 0) {
				rows += 1;
				tokens += 1;
				g.learn(0, 0, 1);
			} else {
				rows += 8;
				tokens += 2;
				g.learn(7, 1, 2);
			}
		}
		// far fewer than the 2.3 rows a token that short rests would cost
		expect(rows * 10).toBeLessThan(tokens * 13);
	});

	it('rests on wrong guesses of the length a forward here takes, and not on right ones', () => {
		const wrong = new Guesser();
		let rows = 0;
		let tokens = 0;
		for (; tokens < 5000; tokens++) {
			const guessed = wrong.resting > 0 ? 0 : EACH_MOST - 1;
			rows += 1 + guessed;
			wrong.learn(guessed, 0, 1);
		}
		// nearly one row a token
		expect(rows * 10).toBeLessThan(tokens * 11);
		const right = new Guesser();
		for (let i = 0; i < 1000; i++) right.learn(EACH_MOST - 1, EACH_MOST - 1, EACH_MOST);
		expect(right.resting).toBe(0);
	});
});
