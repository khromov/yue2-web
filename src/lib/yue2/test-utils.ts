// Helpers for the unit tests (Node only).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { YuE2Backend } from './backend';
import { HOP, LATENT_DIM, MUSIC_END, MUSIC_START } from './constants';
import { TOKENIZER } from './models';

// qwen.tiktoken (2.5 MB) is fetched once from Hugging Face into node_modules/.cache.
const CACHE = join(process.cwd(), 'node_modules/.cache/yue2/qwen.tiktoken');

export async function loadTiktoken(): Promise<string> {
	const local = process.env.QWEN_TIKTOKEN ?? CACHE;
	if (existsSync(local)) return readFileSync(local, 'utf8');
	const url = `https://huggingface.co/${TOKENIZER.repo}/resolve/${TOKENIZER.revision}/${TOKENIZER.path}`;
	const res = await fetch(url);
	if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
	const text = await res.text();
	mkdirSync(dirname(CACHE), { recursive: true });
	writeFileSync(CACHE, text);
	return text;
}

const hash = (h: number, v: number) => {
	h = Math.imul(h ^ v, 0x01000193);
	return h ^ (h >>> 15);
};

/**
 * A backend whose every output depends on everything it should: logits on the whole sequence of
 * their set, a velocity on the state, the time, the frame's code and the prefix, a sample on the
 * latents its decoder hears (`reach` frames a side). So two runs agree only if they gave the
 * engine the same work. It ends the music once a set holds `endAt` codes.
 */
export class HashBackend implements YuE2Backend {
	readonly id = 'webgpu-gguf' as const;
	calls: string[] = [];
	sets: number[][] = [];
	/** What the sound tower was given at each evaluation. */
	nar: { x: Float32Array; T: number; t: number; ids: number[] }[] = [];
	/** What the decoder was given. */
	decoded: Float32Array | null = null;
	constructor(
		private endAt = Infinity,
		private reach = 60
	) {}
	async init() {
		return { adapter: 'hash', features: [], limits: {} };
	}
	private async call(name: string) {
		this.calls.push(name);
	}
	loadAR = () => this.call('loadAR');
	unloadAR = () => this.call('unloadAR');
	loadNAR = () => this.call('loadNAR');
	unloadNAR = () => this.call('unloadNAR');
	loadVAE = () => this.call('loadVAE');
	unloadVAE = () => this.call('unloadVAE');
	async kvConfigure(sets: number, rows: number) {
		this.calls.push(`kvConfigure(${sets})`);
		this.sets = Array.from({ length: sets }, (_, i) => (this.sets[i] ?? []).slice(0, rows));
	}
	kvLength(set: number) {
		return this.sets[set].length;
	}
	kvTrim(set: number, len: number) {
		this.sets[set].length = Math.min(this.sets[set].length, len);
	}
	async kvCopy(src: number, dst: number) {
		this.sets[dst] = [...this.sets[src]];
	}
	async kvFree() {
		this.calls.push('kvFree');
		this.sets = [];
	}
	/** The logits after `ids`, for rows [row0, row0 + rows) of the vocabulary. */
	logits(ids: number[], row0: number, rows: number) {
		const h = ids.reduce(hash, 0x811c9dc5);
		const l = new Float32Array(rows);
		for (let r = 0; r < rows; r++) l[r] = (hash(h, r) >>> 0) / 2 ** 28;
		if (rows && row0 === MUSIC_END) {
			const codes = ids.length - 1 - ids.lastIndexOf(MUSIC_START);
			l[0] = codes >= this.endAt ? 1000 : -1000;
		}
		return l;
	}
	async arForward(set: number, tokens: Int32Array, row0: number, rows: number) {
		this.sets[set].push(...tokens);
		return this.logits(this.sets[set], row0, rows);
	}
	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		const out = new Float32Array(sets.length * rows);
		sets.forEach((s, i) => {
			this.sets[s].push(tokens[i]);
			out.set(this.logits(this.sets[s], row0, rows), i * rows);
		});
		return out;
	}
	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		const ids = this.sets[set].slice(0, arLen);
		this.nar.push({ x: x.slice(), T, t, ids });
		const prefix = (ids.reduce(hash, 0) >>> 0) / 2 ** 32;
		let mean = 0;
		for (const v of x) mean += v / x.length;
		return x.map((v, i) => {
			const code = ids[arLen - 1 - T + Math.floor(i / LATENT_DIM)];
			return 0.7 * v + Math.sin(code + i) + 0.3 * mean + t * prefix;
		});
	}
	/** Each sample: what the frames around it hold, less the further off they are. */
	async vaeDecode(latents: Float32Array, T: number) {
		this.decoded = latents.slice();
		const out = new Float32Array(2 * T * HOP);
		for (let f = 0; f < T; f++) {
			let near = 0;
			for (let g = Math.max(0, f - this.reach); g <= Math.min(T - 1, f + this.reach); g++)
				near += latents[g * LATENT_DIM + (Math.abs(g - f) % LATENT_DIM)] / (1 + Math.abs(g - f));
			for (let i = 0; i < HOP; i++) {
				out[f * HOP + i] = near + i;
				out[(T + f) * HOP + i] = -near - i;
			}
		}
		return out;
	}
	async dispose() {}
}
