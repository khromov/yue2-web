// The stand-in engine under the studio's operations: what a song was made of can be heard in it.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRAME_RATE, HOP, LATENT_DIM, SAMPLE_RATE } from '../../yue2/constants';
import { renderSound, writeMusic } from '../../yue2/edit';
import type { MusicJob, RenderJob } from '../../yue2/edit-types';
import { Session, generate, type Selection } from '../../yue2/pipeline';
import { defaultRequest, type GenerateRequest } from '../../yue2/request';
import { setSourceOpener } from '../../yue2/storage';
import { loadTiktoken } from '../../yue2/test-utils';
import { createBackend } from './engine';
import { AGAIN, pitchOf, soloShift, tuneCode } from './tune';

const selection: Selection = {
	engine: 'mock',
	model: 'ftw-4.6b',
	weights: 'mock',
	decoder: 'map-vae'
};
const request = (over: Partial<GenerateRequest> = {}): GenerateRequest => ({
	...defaultRequest(),
	abc: 'X:1\nM:4/4\nL:1/8\nQ:1/4=100\nK:C\nC8|\n',
	steps: 4,
	lmSeed: 1,
	seed: 2,
	...over
});
const tune = (n: number, shift = 0) => Array.from({ length: n }, (_, k) => tuneCode(k, shift));

/** The note a stretch of one channel sounds, by the sine that answers best. */
function heard(audio: Float32Array, from: number, frames: number): number {
	let best = 0;
	let loudest = 0;
	for (let midi = 24; midi < 108; midi++) {
		const w = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / SAMPLE_RATE;
		let re = 0;
		let im = 0;
		for (let i = 0; i < frames * HOP; i++) {
			re += audio[from * HOP + i] * Math.cos(w * i);
			im += audio[from * HOP + i] * Math.sin(w * i);
		}
		if (re * re + im * im > loudest) [best, loudest] = [midi, re * re + im * im];
	}
	return best;
}

describe('the mock engine', () => {
	let session: Session;
	beforeAll(async () => {
		const bytes = new TextEncoder().encode(await loadTiktoken());
		setSourceOpener(async (url) => ({
			url,
			size: bytes.length,
			read: async (offset, length) => bytes.subarray(offset, offset + length),
			blob: async () => null
		}));
		session = new Session(createBackend);
	}, 60000);
	afterAll(() => setSourceOpener(null));

	const music = (job: Partial<MusicJob>) =>
		writeMusic(session, { selection, request: request(), ...job }, () => {});
	const render = (job: Partial<RenderJob>) =>
		renderSound(session, { selection, request: request(), tokens: [], ...job }, () => {});

	it('sings its 20 s tune, and goes on with it below the floor', async () => {
		const free = request({
			semanticSampling: { ...request().semanticSampling, minTokens: 0 },
			cfgLyrics: null
		});
		const song = await generate(session, selection, free, () => {});
		expect(song.tokens).toEqual(tune(500));
		expect([song.audio.length, song.truncated]).toEqual([2 * 20 * SAMPLE_RATE, false]);
		expect([0, 12, 24, 72].map((f) => heard(song.audio, f, 12))).toEqual([67, 71, 74, 64]);
		// the right channel is 0.9 of the left
		expect(song.audio[song.frames * HOP + 5000] / song.audio[5000]).toBeCloseTo(0.9, 5);

		// 22 s asked and a floor of as much: the end is held back, the tune is not
		const long = await music({ request: request({ duration: 22 }) });
		expect(long.tokens).toEqual(tune(550));
	}, 30000);

	it('keeps a prefix, and plays what follows it above the tune, by the seed', async () => {
		const keep = tune(40);
		const ups = new Set<number>();
		for (const lmSeed of [1, 2, 3, 4, 5, 6]) {
			const r = await music({ keep, request: request({ lmSeed, duration: 3 }) });
			expect(r.tokens.slice(0, 40)).toEqual(keep);
			const up = pitchOf(r.tokens[40]) - pitchOf(tuneCode(40, 0));
			expect(AGAIN).toContain(up);
			expect(r.tokens).toEqual([...keep, ...tune(75, up).slice(40)]);
			ups.add(up);
		}
		expect(ups.size).toBeGreaterThan(1);
	}, 30000);

	it('plays an instrument alone in a register of its own', async () => {
		const solo = async (style: string) =>
			pitchOf((await music({ request: request({ style, duration: 1 }) })).tokens[0]) - 67;
		expect(await solo('solo upright bass, 100 BPM')).toBe(-24);
		expect(await solo('piano solo')).toBe(12);
		expect(await solo('indie folk, upright bass, piano')).toBe(0);
		expect(soloShift('female a cappella vocal, no accompaniment')).toBe(5);
	}, 30000);

	it('paints a window as the stretch of the song it is', async () => {
		const tokens = [...tune(100), ...tune(200, 7).slice(100)];
		const song = await render({ tokens });
		expect(heard(song.audio, 84, 12)).toBe(pitchOf(tokens[84]));
		expect(heard(song.audio, 108, 12)).toBe(pitchOf(tokens[108]));

		const known = song.latents.slice(20 * LATENT_DIM, 200 * LATENT_DIM);
		for (const window of [
			{ from: 90, to: 130, margin: 70 },
			{ from: 90, to: 130, margin: 70, known }
		]) {
			const r = await render({ tokens, window });
			expect([r.audioFrom, r.audioFrames]).toEqual([90 - FRAME_RATE, 40 + 2 * FRAME_RATE]);
			const left = song.audio.slice(r.audioFrom * HOP, (r.audioFrom + r.audioFrames) * HOP);
			expect(r.audio.slice(0, left.length)).toEqual(left);
		}

		// other tokens there: another sound in the window, the old one around it
		const other = tokens.map((c, i) => (i >= 90 && i < 130 ? tuneCode(i, 12) : c));
		const r = await render({ tokens: other, window: { from: 90, to: 130, margin: 70, known } });
		expect(heard(r.audio, 96 - r.audioFrom, 12)).toBe(pitchOf(tokens[96]) + 12);
		expect(heard(r.audio, 72 - r.audioFrom, 12)).toBe(pitchOf(tokens[72]));
	}, 30000);
});
