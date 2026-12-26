// The voice of ?mock: a tone for each word instead of words, another pitch for each, so that a test
// can hear which word comes when. It can't be told how to say something, so its sound goes all the
// way through the stretcher, as that of a real voice of its kind does.

import { hertz } from './stretch';
import type { Sex, Speaker, SpokenSound } from './types';

const RATE = 24000;
const HOP = 0.01;
const VOWEL = 0.16;
const CONSONANT = 0.05;
const GAP = 0.06;
const MIDDLE: Record<Sex, number> = { woman: 60, man: 48 };

/** The pitch of the word at this place in a line, from the middle of the voice. */
export const wordPitch = (sex: Sex, word: number) => MIDDLE[sex] + ((word * 5) % 7) - 3;

export const standIn: Speaker = {
	rate: RATE,
	async speak(text, sex) {
		const sounds: SpokenSound[] = [];
		const pitches: number[] = [];
		let now = 0;
		const put = (seconds: number, midi: number, s: Omit<SpokenSound, 'from' | 'to'>) => {
			sounds.push({ from: now, to: now + seconds, ...s });
			pitches.push(midi);
			now += seconds;
		};
		const words = [...text.matchAll(/[\p{L}\p{M}\d'’]+/gu)];
		if (!words.length) return null;
		words.forEach(({ 0: word, index: at }, w) => {
			if (w) put(GAP, NaN, { vowel: false, stress: 0, at: -1 });
			let stressed = false;
			for (const [run] of word.matchAll(/[aeiouyåäöаеиіоуєїюяы]+|[^aeiouyåäöаеиіоуєїюяы]+/giu)) {
				const vowel = /^[aeiouyåäöаеиіоуєїюяы]/iu.test(run);
				put(vowel ? VOWEL : CONSONANT, wordPitch(sex, w), {
					vowel,
					stress: vowel && !stressed ? 1 : 0,
					at
				});
				stressed ||= vowel;
			}
		});
		put(0.1, NaN, { vowel: false, stress: 0, at: -1 });

		const audio = new Float32Array(Math.round(now * RATE));
		let phase = 0;
		sounds.forEach(({ from, to, vowel }, i) => {
			if (!(pitches[i] > 0)) return;
			const [a, z] = [Math.round(from * RATE), Math.round(to * RATE)];
			for (let n = a; n < z; n++) {
				phase += hertz(pitches[i]) / RATE;
				let x = 0;
				for (let h = 1; h <= 6; h++) x += Math.cos(2 * Math.PI * h * phase) / h;
				audio[n] = (vowel ? 0.16 : 0.05) * x * Math.min(1, (n - a) / 120, (z - n) / 120);
			}
		});
		const pitch = Float32Array.from({ length: Math.ceil(now / HOP) }, (_, i) => {
			const t = (i + 0.5) * HOP;
			return pitches[sounds.findIndex((s) => t < s.to)] ?? NaN;
		});
		return { sounds, pitch, hop: HOP, audio };
	}
};
