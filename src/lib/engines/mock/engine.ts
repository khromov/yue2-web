// A stand-in engine for developing and testing the UI without a GPU or model download.
// Its "music tower" spells a fixed ABC score and a melody of codes, its "sound tower" flows the
// noise to a latent that encodes that melody, and its "decoder" sings it back as sine tones.
// Enabled with ?mock in the URL.

import type { DeviceInfo, KernelReport, YuE2Backend } from '../../yue2/backend';
import {
	ABC_END,
	CODEC_OFFSET,
	HOP,
	LATENT_DIM,
	MUSIC_END,
	PHASES,
	SAMPLE_RATE
} from '../../yue2/constants';
import { TOKENIZER, hfUrl } from '../../yue2/models';
import { openSource } from '../../yue2/storage';
import { Tokenizer } from '../../yue2/tokenizer';

const SCORE = `X:1
T:Mock song
M:4/4
L:1/8
Q:1/4=96
K:G
"G" B2 d2 d2 B2 | "Em" A2 G2 E4 | "C" E2 G2 c2 B2 | "D" A6 z2 |
"G" B2 d2 g2 f2 | "Em" e2 d2 B4 | "C" c2 B2 A2 G2 | "D" A8 |]
`;

const MELODY = [67, 71, 74, 71, 69, 67, 64, 64, 64, 67, 72, 71, 69, 69, 69, 69];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockBackend implements YuE2Backend {
	readonly id = 'mock' as const;
	private lengths: number[] = [];
	private drawn: number[] = [];
	private abcIds: number[] = [];
	/** Index of the first music token of the score (after the header lines). */
	private bodyStart = 0;

	async init(): Promise<DeviceInfo> {
		const src = await openSource(hfUrl(TOKENIZER), { size: TOKENIZER.size });
		const tok = new Tokenizer(new TextDecoder().decode(await src.read(0, src.size)));
		this.abcIds = tok.encode(SCORE);
		this.bodyStart = tok.encode(SCORE.slice(0, SCORE.indexOf('"G"'))).length;
		return { adapter: 'mock engine (no GPU)', features: [], limits: {} };
	}

	private fast = true;
	setFastMode(on: boolean) {
		this.fast = on;
	}
	/** What an M5 Mac's report looks like, for the run panel. */
	kernels(): KernelReport {
		return this.fast
			? { use: 'fast', music: ['fast', 'exact'], sound: ['f16'], decoder: ['fast'] }
			: { use: 'off', music: ['exact'], sound: ['exact'], decoder: ['exact'] };
	}

	private async load(
		label: string,
		onProgress?: (p: { label: string; loaded: number; total: number }) => void
	) {
		const total = 200e6;
		for (let i = 1; i <= 10; i++) {
			await sleep(40);
			onProgress?.({ label, loaded: (total * i) / 10, total });
		}
	}
	loadAR(_m: string, _w: string, onProgress?: Parameters<YuE2Backend['loadAR']>[2]) {
		return this.load('mock-music-tower.bin', onProgress);
	}
	async unloadAR() {}
	loadNAR(_m: string, _w: string, onProgress?: Parameters<YuE2Backend['loadNAR']>[2]) {
		return this.load('mock-sound-tower.bin', onProgress);
	}
	async unloadNAR() {}
	loadVAE(_d: string, onProgress?: Parameters<YuE2Backend['loadVAE']>[1]) {
		return this.load('mock-decoder.bin', onProgress);
	}
	async unloadVAE() {}

	async kvConfigure(sets: number) {
		this.lengths = Array.from({ length: sets }, (_, i) => this.lengths[i] ?? 0);
		this.drawn = Array.from({ length: sets }, (_, i) => this.drawn[i] ?? 0);
	}
	kvLength(set: number) {
		return this.lengths[set] ?? 0;
	}
	kvTrim(set: number, len: number) {
		// the rows dropped were drawn for (a wrong guess of arForwardEach): the tune goes back too
		const cut = Math.max(0, (this.lengths[set] ?? 0) - len);
		this.lengths[set] = (this.lengths[set] ?? 0) - cut;
		this.drawn[set] = Math.max(0, (this.drawn[set] ?? 0) - cut);
	}
	async kvCopy(src: number, dst: number) {
		this.lengths[dst] = this.lengths[src];
		this.drawn[dst] = this.drawn[src];
	}
	async kvFree() {
		this.lengths = [];
		this.drawn = [];
	}

	private logits(set: number, row0: number, rows: number): Float32Array {
		const l = new Float32Array(rows).fill(-20);
		const k = this.drawn[set];
		if (row0 === PHASES.abc.row0) {
			// the tune, then its end; below min_tokens the end is banned and the tune repeats
			const ids = this.abcIds;
			if (k < ids.length) l[ids[k] - row0] = 30;
			else {
				l[ABC_END - row0] = 30;
				l[ids[this.bodyStart + ((k - ids.length) % (ids.length - this.bodyStart))] - row0] = 25;
			}
		} else {
			// a 16-step melody, two codes per beat; the stage ends after 20 s
			const code = CODEC_OFFSET + MELODY[Math.floor(k / 12) % MELODY.length] * 100 + (k % 12);
			l[(k < 500 ? code : MUSIC_END) - row0] = 30;
		}
		return l;
	}

	async arForward(set: number, tokens: Int32Array, row0: number, rows: number) {
		await sleep(Math.min(200, tokens.length / 20));
		this.lengths[set] += tokens.length;
		if (tokens.length > 1) this.drawn[set] = 0;
		return this.logits(set, row0, rows);
	}

	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		await sleep(2);
		const out = new Float32Array(sets.length * rows);
		sets.forEach((s, i) => {
			this.lengths[s] += 1;
			this.drawn[s] += 1;
			out.set(this.logits(s, row0, rows), i * rows);
		});
		return out;
	}

	/** The tokens of one set a step each, in one call: the pipeline's guessed score tokens. */
	async arForwardEach(set: number, tokens: Int32Array, row0: number, rows: number) {
		await sleep(2);
		const out = new Float32Array(tokens.length * rows);
		for (let i = 0; i < tokens.length; i++) {
			this.lengths[set] += 1;
			this.drawn[set] += 1;
			if (rows) out.set(this.logits(set, row0, rows), i * rows);
		}
		return out;
	}

	/** Straight-line flow from the noise to a latent whose channel 0 holds the melody's pitch. */
	async narVelocity(x: Float32Array, T: number, _arLen: number, _set: number, t: number) {
		await sleep(25);
		const v = new Float32Array(x.length);
		const tt = Math.max(t, 1e-3);
		for (let f = 0; f < T; f++) {
			const pitch = MELODY[Math.floor(f / 12) % MELODY.length];
			for (let c = 0; c < LATENT_DIM; c++) {
				const target = c === 0 ? (pitch - 60) / 12 : 0;
				v[f * LATENT_DIM + c] = (x[f * LATENT_DIM + c] - target) / tt;
			}
		}
		return v;
	}

	async vaeDecode(
		latents: Float32Array,
		T: number,
		onProgress?: (done: number, total: number) => void
	) {
		const n = T * HOP;
		const out = new Float32Array(2 * n);
		let phase = 0;
		for (let f = 0; f < T; f++) {
			const midi = 60 + Math.round(latents[f * LATENT_DIM] * 12);
			const freq = 440 * 2 ** ((midi - 69) / 12);
			for (let i = 0; i < HOP; i++) {
				const s = f * HOP + i;
				const env =
					0.25 *
					Math.min(1, (s % (HOP * 12)) / 2000) *
					Math.exp(-((s % (HOP * 12)) / (HOP * 12)) * 2);
				phase += (2 * Math.PI * freq) / SAMPLE_RATE;
				const y = env * (Math.sin(phase) + 0.3 * Math.sin(2 * phase));
				out[s] = y;
				out[n + s] = y * 0.9;
			}
			if (f % 50 === 0) {
				onProgress?.(f, T);
				await sleep(1);
			}
		}
		onProgress?.(T, T);
		return out;
	}

	async dispose() {}
}

export async function createBackend(): Promise<YuE2Backend> {
	return new MockBackend();
}
