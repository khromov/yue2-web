// Guesses how a text goes on, for YuE2Backend.arForwardEach: scores repeat themselves, so what
// followed the last few tokens the last time they were written will often follow them again.
//
// A guess only decides how many tokens one forward reads. Each token is still drawn from the
// model's logits, so a wrong guess costs time and nothing else.
//
// Port of the Blood port's guesser (blood/core/guess.blood).

/**
 * The most tokens one arForwardEach reads: the last token and three guesses. The WebGPU engine's
 * fast matrix-vector kernel takes up to four rows while reading the weights once
 * (kernels.ts GEMV_FAST_MAX); a fifth row would take the slower kernel.
 */
export const EACH_MOST = 4;

/**
 * The shortest repetition that counts, and the longest that is looked at. In scores a single
 * token comes back everywhere: three guesses in four after one are wrong.
 */
const LEAST_MATCH = 2;
const MOST_MATCH = 12;

/**
 * What a right guess is taken to be worth, in rows read for nothing: the forward it saves against
 * a row more in a forward. The Blood port's value; validate.ts benchGuess measures it for the
 * WebGPU engine (`worthRows`).
 */
const RIGHT_IS_WORTH = 4;

/**
 * How far back a repetition is looked for. Scores are shorter; a longer text must not cost more
 * and more.
 */
const LOOK_BACK = 8192;

/** The most rows of credit good guesses can build up. */
const MOST_CREDIT = 32;

/** Tokens written without a guess when the credit is gone, at first and at the most. */
const FIRST_REST = 16;
const LONGEST_REST = 256;

export class Guesser {
	/** Rows that may still be wasted before guessing stops for a while. */
	private credit = MOST_CREDIT / 2;
	/** Tokens left to write without guessing, and how many it will be the next time. */
	private rest = 0;
	private span = FIRST_REST;
	/** Where lastTime found the repetition (kept here: the loop allocates nothing). */
	private place = 0;

	/** Tokens still to write before guessing starts again (0: it guesses). */
	get resting(): number {
		return this.rest;
	}

	/**
	 * How many of `text`'s last tokens stood there before, and (in `place`) where: the longest
	 * repetition and of those the latest. The place is that of the token after them.
	 */
	private lastTime(text: ArrayLike<number>): number {
		const n = text.length;
		this.place = 0;
		let longest = 0;
		if (n < 2) return 0;
		const last = text[n - 1];
		const least = Math.max(n, LOOK_BACK) - LOOK_BACK;
		let i = n - 1;
		while (i > least && longest < MOST_MATCH) {
			i--;
			if (text[i] !== last) continue;
			let same = 1;
			while (same < MOST_MATCH && same <= i && text[i - same] === text[n - 1 - same]) same++;
			if (same > longest) {
				longest = same;
				this.place = i + 1;
			}
		}
		return longest;
	}

	/**
	 * Writes a guess at the tokens after `text` to out[at ..], and gives its length: at most
	 * `most`, and 0 when nothing is worth guessing. A guess is as long as the repetition it rests
	 * on.
	 */
	guess(text: ArrayLike<number>, out: Int32Array, most: number, at = 0): number {
		if (this.rest > 0 || most <= 0) return 0;
		const same = this.lastTime(text);
		if (same < LEAST_MATCH) return 0;
		const n = Math.min(same, most, out.length - at);
		const place = this.place;
		// a guess that runs past the end of the text goes on with itself, as the text would
		for (let i = 0; i < n; i++)
			out[at + i] = place + i < text.length ? text[place + i] : out[at + place + i - text.length];
		return n;
	}

	/**
	 * Takes in what became of a forward: of `guessed` tokens the first `right` were drawn, and
	 * `written` tokens in all.
	 */
	learn(guessed: number, right: number, written: number) {
		if (this.rest > 0) {
			this.rest -= Math.min(this.rest, written);
			if (this.rest === 0) this.credit = MOST_CREDIT / 2;
			return;
		}
		if (guessed === 0) return;
		this.credit = Math.min(this.credit + RIGHT_IS_WORTH * right - guessed, MOST_CREDIT);
		// only a forward that was worth it ends the growth of the rests
		if (RIGHT_IS_WORTH * right >= guessed) this.span = FIRST_REST;
		if (this.credit < 0) {
			this.rest = this.span;
			this.span = Math.min(2 * this.span, LONGEST_REST);
		}
	}
}
