import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web';
import { beforeAll, describe, expect, it } from 'vitest';
import { hearNotes, segment, type Hearing } from './notes';
import type { PitchFinder, PitchRange } from './pitch';
import { distantFinder, PITCH_RATE, swiftF0 } from './pitch';
import { resample } from './resample';
import { plainFinder } from './stand-in';
import { noise, pluck, RATE, silence, sing, sound, type Sung } from './test-sounds';

// The real network, from static/, on the runtime's build for Node
let find: PitchFinder;
beforeAll(async () => {
	ort.env.wasm.numThreads = 1;
	const model = readFileSync('static/studio/swift-f0/swift-f0-0.3.0.bin');
	find = swiftF0(ort, await ort.InferenceSession.create(new Uint8Array(model)));
});

const hear = (x: Float32Array, range: PitchRange = 'normal') =>
	hearNotes(sound(x), find, { range });
const pitches = (h: Hearing) => h.notes.map((n) => n.pitch);

/** The same notes, started within 30 ms and ended within 50. */
function expectNotes({ notes }: Hearing, sung: readonly Sung[]) {
	expect(notes.map((n) => n.pitch)).toEqual(sung.map((n) => n.pitch));
	notes.forEach((n, i) => {
		expect(Math.abs(n.start - sung[i].start)).toBeLessThan(0.03);
		expect(Math.abs(n.end - sung[i].end)).toBeLessThan(0.05);
		expect(n.confidence).toBeGreaterThan(0.8);
	});
}

describe('hearNotes', () => {
	it('hears a sung tune, breaths between and notes joined', async () => {
		const tune = [
			{ start: 0.3, end: 0.8, pitch: 57 },
			{ start: 0.8, end: 1.1, pitch: 60 },
			{ start: 1.1, end: 1.4, pitch: 59 },
			{ start: 1.7, end: 2.6, pitch: 57 }
		];
		expectNotes(await hear(sing(tune, 3, { breath: 0.02 })), tune);
	});

	it('takes a vibrato for one note, a deep one too', async () => {
		for (const vibrato of [0.5, 1, 2]) {
			const tune = [
				{ start: 0.2, end: 1.7, pitch: 64, vibrato },
				{ start: 1.9, end: 2.8, pitch: 62, vibrato }
			];
			const h = await hear(sing(tune, 3));
			expectNotes(h, tune);
			for (const n of h.notes) expect(Math.abs(n.cents)).toBeLessThan(15);
		}
	});

	it('gives a slide to the note it leads to', async () => {
		const tune = [
			{ start: 0.2, end: 0.9, pitch: 64, slide: 2, slideTime: 0.08 },
			{ start: 1.1, end: 1.9, pitch: 60, slide: 5, slideTime: 0.15 }
		];
		expectNotes(await hear(sing(tune, 2.2)), tune);
	});

	it('hears a note sung again as another, with next to no gap', async () => {
		const tune = [0.2, 0.6, 1, 1.4].map((start) => ({ start, end: start + 0.4, pitch: 62 }));
		expectNotes(await hear(sing(tune, 2)), tune);
	});

	it('hears fast notes one by one', async () => {
		const tune = [60, 62, 64, 65, 67, 65, 64, 62].map((pitch, i) => ({
			start: 0.2 + i * 0.125,
			end: 0.325 + i * 0.125,
			pitch
		}));
		const h = await hear(sing(tune, 1.5));
		expectNotes(h, tune);
		// Nor is a run up and down a vibrato
		for (const n of h.notes) expect(Math.abs(n.cents)).toBeLessThan(15);
	});

	describe('hears two notes in quick turn, not a vibrato', () => {
		const inTurn = (a: number, b: number, count: number) =>
			Array.from({ length: count }, (_, i) => (i % 2 ? b : a));

		// As fast as a vibrato goes, a semitone to a major third wide
		for (const [a, b, tempo, inBeat] of [
			[64, 63, 170, 4],
			[60, 62, 150, 4],
			[57, 60, 135, 4],
			[52, 56, 150, 4],
			[64, 62, 180, 3]
		]) {
			const line = inTurn(a, b, 12);
			const step = 60 / tempo / inBeat;

			it(`sung: ${a} and ${b}, ${inBeat} to a beat at ${tempo}`, async () => {
				const tune = line.map((pitch, i) => ({
					start: 0.2 + i * step,
					end: 0.2 + (i + 1) * step,
					pitch
				}));
				expectNotes(await hear(sing(tune, 12 * step + 0.5)), tune);
			});

			it(`plucked: ${a} and ${b}, ${inBeat} to a beat at ${tempo}`, async () => {
				const x = silence(12 * step + 0.8);
				line.forEach((p, i) => pluck(x, 0.2 + i * step, p, 1.05 * step, 0.3));
				expect(pitches(await hear(x))).toEqual(line);
			});
		}
	});

	it('hears sung notes in turn as fast as they can be told apart', async () => {
		const step = 60 / 210 / 4;
		const tune = Array.from({ length: 16 }, (_, i) => ({
			start: 0.2 + i * step,
			end: 0.2 + (i + 1) * step,
			pitch: i % 2 ? 63 : 64
		}));
		expect(pitches(await hear(sing(tune, 16 * step + 0.5)))).toEqual(tune.map((n) => n.pitch));
	});

	it('hears one note where the pitch jumps about by less than a semitone', () => {
		const frames = 80;
		const track = {
			pitch: Float32Array.from({ length: frames }, (_, f) => 60 + (f % 12 < 6 ? 0.25 : -0.25)),
			confidence: new Float32Array(frames).fill(0.95),
			loudness: new Float32Array(frames).fill(-20),
			rate: 62.5
		};
		expect(segment(track, []).notes.map((n) => n.pitch)).toEqual([60]);
	});

	it('hears a semitone that is not struck anew, a little slower', async () => {
		const x = silence(2.4);
		const line = [64, 63, 64, 63, 64, 65, 64, 63, 64, 63];
		line.forEach((p, i) => pluck(x, 0.2 + i * 0.13, p, 0.137, 0.3));
		expect(pitches(await hear(x))).toEqual(line);
	});

	it('hears a plucked string struck again while it rings', async () => {
		const x = silence(2.6);
		[52, 52, 55, 55, 57].forEach((p, i) => pluck(x, 0.2 + i * 0.4, p, 0.45, 0.3));
		expect(pitches(await hear(x))).toEqual([52, 52, 55, 55, 57]);
	});

	it('hears a bass below what the network was made for', async () => {
		const tune = [28, 33, 35, 28].map((pitch, i) => ({
			start: 0.2 + i * 0.5,
			end: 0.6 + i * 0.5,
			pitch
		}));
		expect(pitches(await hear(sing(tune, 2.4), 'low'))).toEqual([28, 33, 35, 28]);
	});

	it('hears nothing in silence, breath or hiss', async () => {
		const random = noise(4);
		expect((await hear(silence(1))).notes).toEqual([]);
		expect((await hear(silence(1.5).map(() => 0.15 * random()))).notes).toEqual([]);
		expect((await hear(silence(0))).notes).toEqual([]);
	});

	it('takes the singer’s own tuning for right', async () => {
		const tune = [60, 62, 64, 65, 67].map((p, i) => ({
			start: 0.2 + i * 0.5,
			end: 0.6 + i * 0.5,
			pitch: p - 0.4
		}));
		const h = await hear(sing(tune, 3));
		expect(pitches(h)).toEqual([60, 62, 64, 65, 67]);
		expect(h.tuning).toBeCloseTo(-39, -1);
		for (const n of h.notes) expect(Math.abs(n.cents)).toBeLessThan(10);
	});

	it('hears louder notes as louder, a quiet recording like a loud one', async () => {
		const tune = [0, 1, 2, 3].map((i) => ({ start: 0.2 + i * 0.5, end: 0.6 + i * 0.5, pitch: 62 }));
		const x = sing(tune, 2.4, { breath: 0 });
		// The third a third as loud
		for (let i = Math.round(1.15 * 48000); i < 1.65 * 48000; i++) x[i] /= 3;
		const loud = (await hear(x)).notes.map((n) => n.velocity);
		expect(loud).toHaveLength(4);
		expect(loud[0]).toBeCloseTo(0.8, 1);
		expect(loud[0] - loud[2]).toBeGreaterThan(0.12);
		const quiet = await hear(x.map((v) => v * 0.02));
		quiet.notes.forEach((n, i) => expect(n.velocity).toBeCloseTo(loud[i], 1));
	});

	it('hears the same whichever frame a run of the network begins with', async () => {
		// Runs are 512 frames: in the second track the border lies elsewhere
		const x = resample(
			sing([{ start: 7, end: 9.5, pitch: 66, vibrato: 0.7 }], 10),
			RATE,
			PITCH_RATE
		);
		const whole = await find(x, 'normal');
		const later = await find(x.slice(200 * 256), 'normal');
		for (let f = 505; f < 520; f++) {
			expect(later.pitch[f - 200]).toBeCloseTo(whole.pitch[f], 2);
			expect(later.confidence[f - 200]).toBeCloseTo(whole.confidence[f], 2);
		}
	});
});

describe('a finder on a server', () => {
	it('gives it as long a sound as it takes, and hears in it what it does here', async () => {
		const x = resample(sing([{ start: 0.5, end: 11, pitch: 57 }], 12), RATE, PITCH_RATE);
		const asked: number[] = [];
		const session = await ort.InferenceSession.create(
			new Uint8Array(readFileSync('static/studio/swift-f0/swift-f0-0.3.0.bin'))
		);
		const scalar = (v: number) => new ort.Tensor('float32', Float32Array.of(v), []);
		const there = distantFinder(async (audio) => {
			asked.push(audio.length);
			const out = await session.run({
				audio: new ort.Tensor('float32', audio, [1, audio.length]),
				fmin: scalar(46.875),
				fmax: scalar(2093.75)
			});
			return { hz: out.pitch.data as Float32Array, sure: out.confidence.data as Float32Array };
		}, 10);
		for (const range of ['normal', 'low'] as const) {
			const [a, b] = [await there(x, range), await find(x, range)];
			expect(a.pitch).toHaveLength(b.pitch.length);
			for (let f = 0; f < b.pitch.length; f += 7) {
				expect(a.pitch[f]).toBeCloseTo(b.pitch[f], 2);
				expect(a.confidence[f]).toBeCloseTo(b.confidence[f], 2);
			}
		}
		// no more at once than the server takes, which is ten seconds more than it says; the low one is half as long
		expect(asked).toHaveLength(3);
		for (const samples of asked) expect(samples / PITCH_RATE).toBeLessThan(11);
	});
});

describe('the stand-in', () => {
	it('hears clean tones without the network', async () => {
		const tune = [57, 60, 64, 64].map((pitch, i) => ({
			start: 0.2 + i * 0.5,
			end: 0.6 + i * 0.5,
			pitch
		}));
		const h = await hearNotes(sound(sing(tune, 2.4)), plainFinder);
		expect(pitches(h)).toEqual([57, 60, 64, 64]);
	});
});
