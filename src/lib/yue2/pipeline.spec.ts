import { beforeAll, describe, expect, it } from 'vitest';
import type { YuE2Backend } from './backend';
import { ABC_END, CODEC_OFFSET, HOP, LATENT_DIM, MUSIC_END, PHASES } from './constants';
import { Session, generate, planScore, scoreProblem, type Selection } from './pipeline';
import { buildPromptIds } from './prompt';
import { defaultRequest, type GenerateRequest } from './request';
import { loadTiktoken } from './test-utils';
import { Tokenizer } from './tokenizer';

const SCORE = 'X:1\nL:1/8\nM:4/4\nK:C\n"C" C2 E2 G2 c2 | "G" B4 G4 |]\n';

/** A backend whose logits follow a script, recording every call. */
class MockBackend implements YuE2Backend {
	readonly id = 'webgpu-gguf' as const;
	calls: string[] = [];
	lengths: number[] = [];
	generated: number[] = [];
	narArgs: { T: number; arLen: number; set: number; t: number }[] = [];
	constructor(
		private abcScript: number[],
		private musicTokens: number
	) {}
	async init() {
		return { adapter: 'mock', features: [], limits: {} };
	}
	async loadAR() {
		this.calls.push('loadAR');
	}
	async unloadAR() {
		this.calls.push('unloadAR');
	}
	async loadNAR() {
		this.calls.push('loadNAR');
	}
	async unloadNAR() {
		this.calls.push('unloadNAR');
	}
	async loadVAE() {
		this.calls.push('loadVAE');
	}
	async unloadVAE() {
		this.calls.push('unloadVAE');
	}
	async kvConfigure(sets: number) {
		this.calls.push(`kvConfigure(${sets})`);
		this.lengths = Array.from({ length: sets }, (_, i) => this.lengths[i] ?? 0);
		this.generated = Array.from({ length: sets }, (_, i) => this.generated[i] ?? 0);
	}
	kvLength(set: number) {
		return this.lengths[set];
	}
	kvTrim(set: number, len: number) {
		this.lengths[set] = Math.min(this.lengths[set], len);
	}
	async kvCopy(src: number, dst: number) {
		this.lengths[dst] = this.lengths[src];
		this.generated[dst] = this.generated[src];
	}
	async kvFree() {
		this.calls.push('kvFree');
		this.lengths = [];
	}
	private logits(set: number, row0: number, rows: number) {
		const l = new Float32Array(rows).fill(-100);
		const k = this.generated[set];
		let target: number;
		if (row0 === PHASES.abc.row0) target = k < this.abcScript.length ? this.abcScript[k] : ABC_END;
		else target = k < this.musicTokens ? CODEC_OFFSET + ((k * 7919) % 32768) : MUSIC_END;
		l[target - row0] = 100;
		return l;
	}
	async arForward(set: number, tokens: Int32Array, row0: number, rows: number) {
		this.calls.push(`arForward(${set},${tokens.length})`);
		this.lengths[set] += tokens.length;
		if (tokens.length > 1) this.generated[set] = 0;
		return this.logits(set, row0, rows);
	}
	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		const out = new Float32Array(sets.length * rows);
		sets.forEach((s, i) => {
			this.lengths[s] += 1;
			this.generated[s] += 1;
			out.set(this.logits(s, row0, rows), i * rows);
		});
		return out;
	}
	async narVelocity(x: Float32Array, T: number, arLen: number, set: number, t: number) {
		this.narArgs.push({ T, arLen, set, t });
		return new Float32Array(x.length).fill(0.01);
	}
	async vaeDecode(latents: Float32Array, T: number) {
		this.calls.push(`vaeDecode(${T})`);
		return new Float32Array(2 * T * HOP);
	}
	async dispose() {}
}

const sel: Selection = {
	engine: 'webgpu-gguf',
	model: 'yue2-3b',
	weights: 'Q6_K',
	decoder: 'map-vae'
};

function request(over: Partial<GenerateRequest> = {}): GenerateRequest {
	const r = defaultRequest();
	r.abcSampling = { ...r.abcSampling, topK: 1, minTokens: 0 };
	r.semanticSampling = { ...r.semanticSampling, topK: 1, minTokens: 0 };
	r.steps = 4;
	r.lmSeed = 7;
	r.seed = 11;
	return { ...r, ...over };
}

describe('pipeline', () => {
	let tok: Tokenizer;
	beforeAll(async () => {
		tok = new Tokenizer(await loadTiktoken());
	}, 60000);

	function session(backend: MockBackend) {
		const s = new Session(async () => backend);
		s.tokenizer = tok;
		return s;
	}

	it('plans the score the logits spell', async () => {
		const backend = new MockBackend(tok.encode(SCORE), 10);
		const plan = await planScore(session(backend), sel, request(), () => {});
		expect(plan.score).toBe(SCORE);
		expect(plan.truncated).toBe(false);
		expect(scoreProblem(plan.score)).toBeNull();
	});

	it('runs the whole song with dual guidance and hands the NAR a sealed cache', async () => {
		const backend = new MockBackend(tok.encode(SCORE), 50);
		const result = await generate(session(backend), sel, request({ solver: 'midpoint' }), () => {});
		expect(result.tokens.length).toBe(50);
		expect(result.score).toBe(SCORE);
		// three streams prefilled: conditional, unconditional, lyricless
		expect(backend.calls.filter((c) => c === 'kvConfigure(3)').length).toBe(1);
		// the NAR attends to prompt + codes + MUSIC_END, and the set was not re-forwarded
		const arLen = backend.narArgs[0].arLen;
		const prompt = arLen - 50 - 1;
		expect(prompt).toBeGreaterThan(tok.encode(SCORE).length);
		expect(backend.narArgs.length).toBe(8); // 4 midpoint steps × 2 evaluations
		expect(backend.narArgs.every((a) => a.T === 50 && a.set === 0)).toBe(true);
		expect(backend.narArgs[0].t).toBeCloseTo(1, 6);
		// one tower at a time
		expect(backend.calls.filter((c) => /load|unload|vaeDecode|kvFree/.test(c))).toEqual([
			'loadAR',
			'unloadAR',
			'loadNAR',
			'unloadNAR',
			'kvFree',
			'loadVAE',
			'vaeDecode(50)'
		]);
		expect(result.latents.length).toBe(50 * LATENT_DIM);
		expect(result.audio.length).toBe(2 * 50 * HOP);
	});

	it('caps the music at the requested duration and marks it truncated', async () => {
		const backend = new MockBackend(tok.encode(SCORE), 1000);
		const result = await generate(
			session(backend),
			sel,
			request({ duration: 2, cfgScale: 1, cfgLyrics: null }),
			() => {}
		);
		expect(result.tokens.length).toBe(50);
		expect(result.truncated).toBe(true);
		expect(backend.calls).toContain('kvConfigure(1)');
		const r = request();
		const prompt = buildPromptIds(
			(t) => tok.encode(t),
			'full',
			r.style,
			r.lyrics,
			tok.encode(SCORE)
		);
		expect(backend.narArgs[0].arLen).toBe(prompt.length + 50 + 1); // sealed with the end token
	});

	it('replays given tokens by re-reading them through the AR', async () => {
		const backend = new MockBackend([], 0);
		const codes = Array.from({ length: 30 }, (_, i) => i * 3);
		const result = await generate(
			session(backend),
			sel,
			request({ cot: 'off', semanticTokens: codes }),
			() => {}
		);
		expect(result.tokens).toEqual(codes);
		const forward = backend.calls.filter((c) => c.startsWith('arForward(0,'));
		expect(forward.length).toBe(1);
		expect(backend.narArgs[0].arLen).toBe(Number(forward[0].match(/,(\d+)\)/)![1]));
	});

	it('frees the KV cache when a run is cancelled mid-stage', async () => {
		const backend = new MockBackend(tok.encode(SCORE), 500);
		const ctl = new AbortController();
		const run = generate(
			session(backend),
			sel,
			request({ semanticSampling: { ...request().semanticSampling, topK: 1, minTokens: 0 } }),
			(e) => {
				if (e.type === 'progress' && e.stage === 'music' && e.done === 20) ctl.abort();
			},
			ctl.signal
		);
		await expect(run).rejects.toThrow();
		expect(backend.calls.at(-1)).toBe('kvFree');
		expect(backend.narArgs.length).toBe(0);
	});

	it('uses the protocol guidance (1.01, two streams) in off mode when asked for the default', async () => {
		const backend = new MockBackend([], 30);
		await generate(
			session(backend),
			sel,
			request({ cot: 'off', cfgScale: -1, cfgLyrics: null }),
			() => {}
		);
		expect(backend.calls).toContain('kvConfigure(2)');
	});

	it('refuses replay tokens outside the codec range', async () => {
		const backend = new MockBackend([], 0);
		await expect(
			generate(session(backend), sel, request({ cot: 'off', semanticTokens: [1, 40000] }), () => {})
		).rejects.toThrow(/codec/);
	});

	it('the score guard rejects a plan without a key', () => {
		expect(scoreProblem('X:1\nM:4/4\nC D E F|')).toMatch(/key/);
	});
});
