// A stand-in engine for developing and testing the UI without a GPU or model download.
// Its "music tower" spells a fixed ABC score and a melody of codes, its "sound tower" flows the
// noise to latents that hold what the codes say, and its "decoder" sings them back as sine tones,
// each frame by itself. So the sound tells what it was made of (tune.ts): the tune, an
// instrument alone (lower or higher, by the style line), and what was written after kept tokens
// (above the tune, by the seed). Enabled with ?mock in the URL.

import type { DeviceInfo, KernelReport, YuE2Backend } from '../../yue2/backend';
import {
	ABC_END,
	ABC_START,
	CODEC_OFFSET,
	HOP,
	LATENT_DIM,
	MUSIC_END,
	MUSIC_START,
	PHASES,
	SAMPLE_RATE
} from '../../yue2/constants';
import { TOKENIZER, hfUrl } from '../../yue2/models';
import { openSource } from '../../yue2/storage';
import { Tokenizer } from '../../yue2/tokenizer';
import { AGAIN, NOTE, pitchOf, placeOf, soloShift, tuneCode } from './tune';

const SCORE = `X:1
T:Mock song
M:4/4
L:1/8
Q:1/4=96
K:G
"G" B2 d2 d2 B2 | "Em" A2 G2 E4 | "C" E2 G2 c2 B2 | "D" A6 z2 |
"G" B2 d2 g2 f2 | "Em" e2 d2 B4 | "C" c2 B2 A2 G2 | "D" A8 |]
`;

/** Music tokens the stage writes before it ends: 20 s. */
const LENGTH = 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One set of the KV cache: the ids it has read. */
interface KvSet {
	ids: number[];
	/** Where the prompt ends: the ids after it were drawn. */
	prompt: number;
	/** Where the music begins; kept tokens are part of the prompt. */
	music: number;
}

class MockBackend implements YuE2Backend {
	readonly id = 'mock' as const;
	private sets: KvSet[] = [];
	private tok: Tokenizer | null = null;
	private abcIds: number[] = [];
	/** Semitones from the tune, by the style of the last prompt set 0 read. */
	private shift = 0;
	/** Index of the first music token of the score (after the header lines). */
	private bodyStart = 0;

	async init(): Promise<DeviceInfo> {
		const src = await openSource(hfUrl(TOKENIZER), { size: TOKENIZER.size });
		const tok = new Tokenizer(new TextDecoder().decode(await src.read(0, src.size)));
		this.tok = tok;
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
		this.sets = Array.from(
			{ length: sets },
			(_, i) => this.sets[i] ?? { ids: [], prompt: 0, music: 0 }
		);
	}
	kvLength(set: number) {
		return this.sets[set]?.ids.length ?? 0;
	}
	kvTrim(set: number, len: number) {
		// the rows dropped were drawn for (a wrong guess of arForwardEach): the tune goes back too
		const s = this.sets[set];
		s.ids.length = Math.min(s.ids.length, len);
		s.prompt = Math.min(s.prompt, len);
		s.music = Math.min(s.music, len);
	}
	async kvCopy(src: number, dst: number) {
		this.sets[dst] = { ...this.sets[src], ids: [...this.sets[src].ids] };
	}
	async kvFree() {
		this.sets = [];
	}

	private logits(set: number, row0: number, rows: number): Float32Array {
		const l = new Float32Array(rows).fill(-20);
		const { ids: read, prompt, music } = this.sets[set];
		const drawn = read.length - prompt;
		if (row0 === PHASES.abc.row0) {
			// the tune, then its end; below min_tokens the end is banned and the tune repeats
			const ids = this.abcIds;
			if (drawn < ids.length) l[ids[drawn] - row0] = 30;
			else {
				l[ABC_END - row0] = 30;
				const body = ids.length - this.bodyStart;
				l[ids[this.bodyStart + ((drawn - ids.length) % body)] - row0] = 25;
			}
		} else {
			// a 16-step melody, a code a frame; the stage ends after 20 s, and below min_tokens,
			// where the end is banned, the melody goes on
			const k = read.length - music;
			const ended = drawn >= LENGTH;
			if (ended) l[MUSIC_END - row0] = 30;
			for (const up of this.stepsUp(set, k, drawn))
				l[CODEC_OFFSET + tuneCode(k, this.shift + up) - row0] = ended ? 10 : 30;
		}
		return l;
	}

	/** Semitones above the tune for frame k: one, or a choice for the sampler's seed. */
	private stepsUp(set: number, k: number, drawn: number): number[] {
		// nothing was kept: the tune itself
		if (k === drawn) return [0];
		if (drawn === 0) return AGAIN;
		// the sampler has chosen: go on with what it took
		const last = this.sets[set].ids[this.sets[set].ids.length - 1] - CODEC_OFFSET;
		return [pitchOf(last) - pitchOf(tuneCode(k - 1, this.shift))];
	}

	async arForward(set: number, tokens: Int32Array, row0: number, rows: number) {
		await sleep(Math.min(200, tokens.length / 20));
		const s = this.sets[set];
		s.ids.push(...tokens);
		if (tokens.length > 1) {
			s.prompt = s.ids.length;
			s.music = s.ids.lastIndexOf(MUSIC_START) + 1;
			if (set === 0) this.shift = this.shiftOf(s.ids);
		}
		return this.logits(set, row0, rows);
	}

	private shiftOf(ids: number[]): number {
		const end = ids.indexOf(ABC_START);
		const text = this.tok!.decode(ids.slice(0, end < 0 ? 0 : end));
		return soloShift(/\n\[Tags\]\n(.*)\n/.exec(text)?.[1] ?? '');
	}

	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		await sleep(2);
		const out = new Float32Array(sets.length * rows);
		sets.forEach((s, i) => {
			this.sets[s].ids.push(tokens[i]);
			if (rows) out.set(this.logits(s, row0, rows), i * rows);
		});
		return out;
	}

	/** The tokens of one set a step each, in one call: the pipeline's guessed score tokens. */
	async arForwardEach(set: number, tokens: Int32Array, row0: number, rows: number) {
		await sleep(2);
		const out = new Float32Array(tokens.length * rows);
		for (let i = 0; i < tokens.length; i++) {
			this.sets[set].ids.push(tokens[i]);
			if (rows) out.set(this.logits(set, row0, rows), i * rows);
		}
		return out;
	}

	/** Straight-line flow from the noise to latents: channel 0 a code's pitch, 1 its place. */
	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		await sleep(25);
		const v = new Float32Array(x.length);
		const tt = Math.max(t, 1e-3);
		// the set ends with a code for each frame and the end token
		const first = arLen - 1 - T;
		for (let f = 0; f < T; f++) {
			const code = this.sets[set].ids[first + f] - CODEC_OFFSET;
			const targets = [(pitchOf(code) - 60) / 12, placeOf(code) / NOTE];
			for (let c = 0; c < LATENT_DIM; c++) {
				const target = targets[c] ?? 0;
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
		for (let f = 0; f < T; f++) {
			const midi = 60 + Math.round(latents[f * LATENT_DIM] * 12);
			const freq = 440 * 2 ** ((midi - 69) / 12);
			// the frame knows its place in its note, so a part decodes to the samples of the whole
			const place = Math.min(NOTE - 1, Math.max(0, Math.round(latents[f * LATENT_DIM + 1] * NOTE)));
			for (let i = 0; i < HOP; i++) {
				const at = place * HOP + i;
				const env = 0.25 * Math.min(1, at / 2000) * Math.exp(-(at / (HOP * NOTE)) * 2);
				const phase = (2 * Math.PI * freq * at) / SAMPLE_RATE;
				const y = env * (Math.sin(phase) + 0.3 * Math.sin(2 * phase));
				out[f * HOP + i] = y;
				out[n + f * HOP + i] = y * 0.9;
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
