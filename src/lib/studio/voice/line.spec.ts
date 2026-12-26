// Whole lines, from the lyrics to samples, with the stand-in: each of its words is a tone, so where a
// word comes and how high it is can be heard.
import { describe, expect, it } from 'vitest';
import { layLine, makeLine } from './line';
import { nearestTone } from './plan';
import { standIn } from './stand-in';
import { hertz } from './stretch';
import type { Speaker, VoiceLine } from './types';

const text = 'the last bus is here';
const starts = [0, 0.6, 1.1, 1.7, 2.3];
const line = (o: Partial<VoiceLine> = {}): VoiceLine => ({
	lang: 'en',
	sex: 'woman',
	text,
	words: [...text.matchAll(/\w+/g)].map((m) => ({
		from: m.index,
		to: m.index + m[0].length,
		syllables: 1
	})),
	way: 'sing',
	notes: starts.map((at, i) => ({ at, long: 0.45, midi: 69 + [0, 3, -2, 5, 7][i] })),
	chords: [],
	octave: -12,
	room: 4,
	...o
});
const made = async (l: VoiceLine, speaker: Speaker = standIn) =>
	makeLine(speaker, (await speaker.speak(l.text, l.sex))!, l);

/** How much of a pitch there is in 48 kHz sound at a moment, against all there is. */
function shareOf(audio: Int16Array, seconds: number, midi: number, window = 0.12): number {
	const from = Math.round(seconds * 48000);
	const n = Math.round(window * 48000);
	let [re, im, all] = [0, 0, 0];
	for (let i = 0; i < n; i++) {
		const x = (audio[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
		const w = (2 * Math.PI * hertz(midi) * i) / 48000;
		re += x * Math.cos(w);
		im += x * Math.sin(w);
		all += x * x;
	}
	return all ? (re * re + im * im) / (all * n) : 0;
}

describe('makeLine', () => {
	it('sings each word on its note: when, and how high', async () => {
		const l = line();
		const { audio, at } = await made(l);
		l.notes.forEach((n) => {
			// a little into the note, past the glide
			const heard = [-3, -2, -1, 0, 1, 2, 3].map((off) =>
				shareOf(audio, n.at - at + 0.06, n.midi - 12 + off)
			);
			expect(heard.indexOf(Math.max(...heard))).toBe(3);
		});
		// and nothing sounds long before the first
		expect(at).toBeGreaterThan(-0.25);
		expect(at).toBeLessThan(0);
	});

	it('reads at the nearest tones of the chord that is under each word', async () => {
		const chords = [
			{ at: 0, classes: [9, 0, 4] },
			{ at: 1.6, classes: [5, 9, 0] }
		];
		const l = line({ way: 'read', chords, octave: 0 });
		const spoken = (await standIn.speak(l.text, l.sex))!;
		const { syllables, plan } = await layLine(standIn, spoken, l);
		expect(syllables.length).toBeGreaterThan(4);
		for (const { from, tones } of syllables) {
			const { classes } = from + plan.start < 1.58 ? chords[0] : chords[1];
			expect(classes).toContain(tones[0].midi % 12);
			// near to where it was said, not in some other octave
			expect(Math.abs(tones[0].midi - 60)).toBeLessThan(8);
		}
		expect(nearestTone(60, chords[0].classes)).toBe(60);
	});

	it('says where each word begins, in its own seconds', async () => {
		const { words, at } = await made(line());
		expect(words).toHaveLength(5);
		words.forEach((w, i) => {
			// a consonant or two before the note
			expect(w + at).toBeLessThanOrEqual(starts[i] + 1e-6);
			expect(w + at).toBeGreaterThan(starts[i] - 0.25);
		});
	});

	it('is over when the next line begins, however much there is to say', async () => {
		const room = 0.7;
		const { audio, at } = await made(line({ room, notes: [{ at: 0, long: 0.3, midi: 69 }] }));
		expect(audio.length / 48000 + at).toBeLessThanOrEqual(room + 1e-3);
		// and goes out there
		expect(Math.max(...audio.subarray(-40).map(Math.abs))).toBeLessThan(200);
	});

	it('is read plainly where there are no notes', async () => {
		const l = line({ notes: [] });
		const spoken = (await standIn.speak(l.text, l.sex))!;
		const { audio, plan } = await layLine(standIn, spoken, l);
		expect(plan.beats).toEqual([]);
		// the samples it was spoken with, from the first word to the last
		const from = Math.round(plan.lengths[0] * standIn.rate);
		let most = 0;
		for (let i = from + 500; i < from + 20000; i++)
			most = Math.max(most, Math.abs(audio[i] - spoken.audio![i]));
		expect(most).toBeLessThan(0.02);
	});

	it('is never louder than there is room for', async () => {
		const loud: Speaker = {
			...standIn,
			speak: async (...a) => {
				const s = (await standIn.speak(...a))!;
				return { ...s, audio: s.audio!.map((x) => x * 6) };
			}
		};
		const { audio } = await made(line(), loud);
		const peak = audio.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
		expect(peak).toBeLessThanOrEqual(Math.ceil(32767 * 10 ** (-0.3 / 20)));
		expect(peak).toBeGreaterThan(28000);
	});

	it('tells a voice that can be told, in whole hops, and holds what it would not', async () => {
		const asked: { hops: readonly number[]; pitch: Float32Array }[] = [];
		const told: Speaker = {
			...standIn,
			speak: async (...a) => ({ ...(await standIn.speak(...a))!, audio: null }),
			// a pure voice at the pitch it is told, as long as it is told
			async shape(_text, _sex, hops, pitch) {
				asked.push({ hops, pitch });
				const n = Math.round(hops.reduce((a, b) => a + b, 0) * 0.01 * 24000);
				let phase = 0;
				return Float32Array.from({ length: n }, (_, i) => {
					phase += hertz(pitch[Math.floor(i / 240)]) / 24000;
					let x = 0;
					for (let h = 1; h < 7; h++) x += Math.cos(2 * Math.PI * h * phase) / h;
					return 0.15 * x;
				});
			}
		};
		const l = line({
			notes: starts.map((at) => ({ at: at * 1.5, long: 0.85, midi: 72 })),
			room: 6
		});
		const { audio, at } = await made(l, told);
		expect(asked).toHaveLength(1);
		const [{ hops, pitch }] = asked;
		expect(pitch).toHaveLength(hops.reduce((a, b) => a + b, 0));
		expect(hops.every((h) => Number.isInteger(h) && h >= 0)).toBe(true);
		// 0.16 s of vowel are asked for three times as long at the most, and held for the rest
		expect(Math.max(...hops)).toBeLessThanOrEqual(48);
		for (const n of l.notes) {
			expect(shareOf(audio, n.at - at + 0.1, 60)).toBeGreaterThan(0.2);
			expect(shareOf(audio, n.at - at + 0.5, 60)).toBeGreaterThan(0.2);
		}
	});
});
