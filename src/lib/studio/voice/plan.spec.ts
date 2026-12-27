import { describe, expect, it } from 'vitest';
import {
	bendPitch,
	giveNotes,
	LIMITS,
	nearestTone,
	octaveFor,
	placesOf,
	planLine,
	wordsOf,
	type Plan
} from './plan';
import type { LineNote, LineWord, SpokenSound } from './types';

/**
 * A line spoken: words of sounds, "s ta'r": consonants 0.05 s, vowels 0.1 s, 0.04 s between words.
 * A vowel with ' after it is stressed.
 */
function speak(line: string) {
	const sounds: SpokenSound[] = [];
	const words: LineWord[] = [];
	let now = 0;
	const put = (seconds: number, s: Omit<SpokenSound, 'from' | 'to'>) => {
		sounds.push({ from: now, to: now + seconds, ...s });
		now += seconds;
	};
	put(0.05, { vowel: false, stress: 0, at: -1 });
	let at = 0;
	line.split(' ').forEach((word, w) => {
		if (w) put(0.04, { vowel: false, stress: 0, at: -1 });
		const vowels = [...word.matchAll(/[aeiou]'?/g)];
		for (const [s] of word.matchAll(/[a-z]'?/g)) {
			const vowel = /[aeiou]/.test(s);
			put(vowel ? 0.1 : 0.05, { vowel, stress: s.length > 1 ? 1 : 0, at });
		}
		words.push({ from: at, to: at + word.length, syllables: vowels.length });
		at += word.length + 1;
	});
	put(0.1, { vowel: false, stress: 0, at: -1 });
	return { sounds, words };
}
const notesAt = (...at: number[]): LineNote[] =>
	at.map((t, i) => ({ at: t, long: (at[i + 1] ?? t + 0.5) - t, midi: 60 + i }));

/** Where the vowels are in the song, in seconds from the line's start. */
const vowelsOf = (sounds: readonly SpokenSound[], plan: Plan) =>
	placesOf(plan)
		.filter((_, i) => sounds[i].vowel)
		.map(([from]) => from + plan.start);
const close = (a: number[], b: number[]) => {
	expect(a).toHaveLength(b.length);
	a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 6));
};

describe('planLine', () => {
	const { sounds, words } = speak('ba da ga');

	it('puts every vowel of a sung line on its note, what comes before it early', () => {
		const at = [0, 0.7, 1.2];
		const plan = planLine(sounds, words, notesAt(...at), 2.5, 'sing');
		close(vowelsOf(sounds, plan), at);
		// the silence and the b before the first vowel
		expect(plan.start).toBeCloseTo(-0.1);
		close(plan.late, [0, 0, 0]);
	});

	it('puts the stressed vowel of each word on its note when it only reads', () => {
		const line = speak("ada' ga'ba");
		const at = [0, 0.4, 0.9, 1.3];
		const plan = planLine(line.sounds, line.words, notesAt(...at), 3, 'read');
		const vowels = vowelsOf(line.sounds, plan);
		expect(vowels[1]).toBeCloseTo(0.4);
		expect(vowels[2]).toBeCloseTo(0.9);
		// the others stay as near as they are spoken
		expect(vowels[0]).toBeCloseTo(0.25);
		expect(vowels[3]).toBeLessThan(1.3);
	});

	it('holds a vowel only so far, and is silent for the rest', () => {
		for (const way of ['read', 'sing'] as const) {
			const plan = planLine(sounds, words, notesAt(0, 3, 6), 9, way);
			close(vowelsOf(sounds, plan), [0, 3, 6]);
			const { hold, holdMost } = LIMITS[way];
			const longest = Math.max(...plan.lengths);
			expect(longest).toBeCloseTo(Math.min(holdMost, 0.1 * hold));
			expect(plan.rests.filter((r) => r > 1)).toHaveLength(2);
		}
	});

	it('stops with a note that ends before the next one begins', () => {
		const notes = [
			{ at: 0, long: 0.2, midi: 60 },
			{ at: 0.7, long: 0.2, midi: 60 },
			{ at: 1.4, long: 0.2, midi: 60 }
		];
		const plan = planLine(sounds, words, notes, 3, 'sing');
		close(vowelsOf(sounds, plan), [0, 0.7, 1.4]);
		expect(plan.rests.filter((r) => r > 0).every((r) => r >= 0.4)).toBe(true);
	});

	it('leaves no silence that is too short to be one', () => {
		for (let gap = 0.2; gap < 1.4; gap += 0.013) {
			const plan = planLine(sounds, words, notesAt(0, gap, 2 * gap), 4, 'read');
			for (const rest of plan.rests)
				if (rest > 1e-9) expect(rest).toBeGreaterThanOrEqual(0.08 - 1e-9);
			close(vowelsOf(sounds, plan), [0, gap, 2 * gap]);
		}
	});

	it('hurries when there is too little room, not without end, and catches up', () => {
		const line = speak('bada gada bada gada ba');
		// four notes far too close, and then time
		const at = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 2, 2.4, 2.8];
		const plan = planLine(line.sounds, line.words, notesAt(...at), 4, 'sing');
		const { hurry } = LIMITS.sing;
		plan.lengths.forEach((n, i) => {
			const own = line.sounds[i].to - line.sounds[i].from;
			if (line.sounds[i].at >= 0) expect(n).toBeGreaterThanOrEqual(own * hurry - 1e-9);
		});
		expect(Math.max(...plan.late)).toBeGreaterThan(0.2);
		close(plan.late.slice(6), [0, 0, 0]);
	});

	it('is done before the next line begins, where it can be', () => {
		const plan = planLine(sounds, words, [{ at: 0, long: 9, midi: 60 }], 1, 'sing');
		const last = wordsOf(sounds, words).findLastIndex((w) => w >= 0);
		expect(placesOf(plan)[last][1] + plan.start).toBeLessThanOrEqual(0.9 + 1e-9);
	});

	it('reads at its own pace where there is nothing to follow, faster only for the next line', () => {
		const slow = planLine(sounds, words, [], 3, 'sing');
		expect(slow.lengths).toEqual(sounds.map((s) => s.to - s.from));
		expect(vowelsOf(sounds, slow)[0]).toBeCloseTo(0);
		const fast = planLine(sounds, words, [], 0.5, 'read');
		expect(fast.lengths[1] / slow.lengths[1]).toBeCloseTo(0.4 / 0.48);
		const most = planLine(sounds, words, [], 0.1, 'read');
		expect(most.lengths[1] / slow.lengths[1]).toBeCloseTo(LIMITS.read.hurry);
	});

	it('never moves anything backwards, whatever the notes are', () => {
		for (let k = 0; k < 40; k++) {
			const at = Array.from({ length: 1 + (k % 7) }, (_, i) => i * (0.02 + ((k * 37) % 50) / 40));
			for (const way of ['read', 'sing'] as const) {
				const line = speak("ba'da ga ada'ga ba");
				const plan = planLine(line.sounds, line.words, notesAt(...at), at.at(-1)! + 1, way);
				expect(Math.min(...plan.lengths, ...plan.rests)).toBeGreaterThanOrEqual(0);
				expect(plan.lengths.concat(plan.start).every(Number.isFinite)).toBe(true);
			}
		}
	});
});

describe('giveNotes', () => {
	const given = (line: string, syllables: number[], notes: number) => {
		const { sounds, words } = speak(line);
		words.forEach((w, i) => (w.syllables = syllables[i]));
		const tune = notesAt(...Array.from({ length: notes }, (_, i) => i));
		return giveNotes(sounds, wordsOf(sounds, words), words, tune).map((b) => [
			b.word,
			b.notes.map((n) => n.at).join('')
		]);
	};

	it('gives each vowel its own', () => {
		expect(given('ba da', [1, 1], 2)).toEqual([
			[0, '0'],
			[1, '1']
		]);
	});
	it('keeps the next word in its place when a dictionary has more vowels than the tune', () => {
		// "every" with three, sung on two
		expect(given('abada ga', [2, 1], 3)).toEqual([
			[0, '0'],
			[0, '1'],
			[1, '2']
		]);
	});
	it('and when it has fewer: one vowel carries the notes', () => {
		// "fire" with one, sung on two
		expect(given('ba ga', [2, 1], 3)).toEqual([
			[0, '01'],
			[1, '2']
		]);
	});
	it('gives the last syllable the notes that are left', () => {
		expect(given('ba ga', [1, 1], 4)).toEqual([
			[0, '0'],
			[1, '123']
		]);
	});
	it('lets words share a note, the first of them on it', () => {
		expect(given('ba ga da ba', [1, 1, 1, 1], 2)).toEqual([
			[0, '0'],
			[2, '1']
		]);
	});
	it('leaves out a word without a syllable', () => {
		expect(given('ba b ga', [1, 0, 1], 2)).toEqual([
			[0, '0'],
			[2, '1']
		]);
	});
});

describe('pitch', () => {
	it('finds the nearest tone of a chord, and leaves a pitch alone without one', () => {
		const am = [9, 0, 4];
		expect(nearestTone(60.4, am)).toBe(60);
		expect(nearestTone(62.2, am)).toBe(64);
		expect(nearestTone(55, am)).toBe(57);
		expect(nearestTone(60.4, [])).toBe(60.4);
	});

	it('brings a tune to where the voice is, by whole octaves', () => {
		expect(octaveFor([72, 74, 76], 60.5)).toBe(-12);
		expect(octaveFor([64, 65, 67], 53)).toBe(-12);
		expect(octaveFor([50, 52, 53], 60.5)).toBe(12);
		expect(Object.is(octaveFor([60, 62], 60.5), 0)).toBe(true);
	});

	it('goes from tone to tone with a glide, keeping a part of the voice’s own movement', () => {
		const hop = 0.01;
		const own = Float32Array.from({ length: 100 }, (_, i) => 60 + (i % 2 ? 1 : -1));
		const out = bendPitch(
			own,
			hop,
			[
				{ from: 0, to: 0.5, tones: [{ from: 0, midi: 64 }] },
				{ from: 0.5, to: 1, tones: [{ from: 0.5, midi: 67 }] }
			],
			0.2
		);
		expect((out[20] + out[21]) / 2).toBeCloseTo(64);
		expect(Math.abs(out[20] - out[21])).toBeCloseTo(0.4);
		expect((out[80] + out[81]) / 2).toBeCloseTo(67);
		// half way as the note begins
		expect((out[49] + out[50]) / 2).toBeCloseTo(65.5, 0);
	});
});
