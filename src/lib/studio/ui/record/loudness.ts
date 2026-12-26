// Whether a microphone is set well, in one word: from what came in over the last seconds.

import { gainToDb } from '../../audio/sound';

/**
 * silent: nothing that could be singing; quiet: it will be hiss when turned up; good; loud: at the
 * end of what the input can take, where it is cut off.
 */
export type Verdict = 'silent' | 'quiet' | 'good' | 'loud';

/** dB of the loudest sample from which on it is the next word. */
const QUIET = -45;
const GOOD = -26;
const LOUD = -1.5;

/** Seconds a peak counts for: a phrase with its breath. */
const HEARD = 3;
/** One that was too loud is news for longer. */
const WARNED = 6;

export const verdictOf = (peak: number): Verdict => {
	const db = gainToDb(peak);
	return db >= LOUD ? 'loud' : db >= GOOD ? 'good' : db >= QUIET ? 'quiet' : 'silent';
};

/** Keeps the highest peaks of the last while. */
export class Loudness {
	private heard: { at: number; peak: number }[] = [];

	/** `now` in seconds, of any clock that only goes forward. */
	add(peak: number, now: number): this {
		// what is both older and quieter says nothing any more
		while (this.heard.length && this.heard[this.heard.length - 1].peak <= peak) this.heard.pop();
		this.heard.push({ at: now, peak });
		const keeps = (h: { at: number; peak: number }) =>
			now - h.at <= (verdictOf(h.peak) === 'loud' ? WARNED : HEARD);
		while (this.heard.length > 1 && !keeps(this.heard[0])) this.heard.shift();
		return this;
	}

	/** Linear; 0: nothing yet. */
	get peak(): number {
		return this.heard[0]?.peak ?? 0;
	}

	get verdict(): Verdict {
		return verdictOf(this.peak);
	}

	clear() {
		this.heard = [];
	}
}
