// Fast mode's guessed score tokens (pipeline.ts writeAhead) against the loop of one forward per
// token, on a backend that follows a script: the same tokens, cache and events either way. After
// the Blood port's tests (blood/core/pipeline_tests.blood).

import { beforeAll, describe, expect, it } from 'vitest';
import type { YuE2Backend } from './backend';
import { ABC_END, ABC_START, CODEC_OFFSET, HOP, MUSIC_END, MUSIC_START, PHASES } from './constants';
import { EACH_MOST } from './guess';
import { Session, generate, planScore, type PipelineEvent, type Selection } from './pipeline';
import { defaultRequest, type GenerateRequest } from './request';
import { loadTiktoken } from './test-utils';
import { Tokenizer } from './tokenizer';

/** The logits after a set's tokens; the stage's own begin at `from`. */
type Answer = (tokens: number[], from: number, logits: Float32Array) => void;

/** A token no script holds: what a set that is not the script so far answers. */
const POISON = 150000;

/** Spells `ids`, then the end. A set that strayed from them (a wrong guess kept) says so. */
const spell =
	(ids: number[]): Answer =>
	(tokens, from, logits) => {
		const n = tokens.length - from;
		let ok = n <= ids.length;
		for (let i = 0; ok && i < n; i++) ok = tokens[from + i] === ids[i];
		logits[ok ? (n < ids.length ? ids[n] : ABC_END) : POISON] = 90;
	};

/**
 * A score of six kinds of token that repeats itself, but never for sure: the last two tokens
 * favour one, all tokens together favour another, and the seed's draw decides. It ends after
 * some forty tokens.
 */
const toss: Answer = (tokens, from, logits) => {
	let h = 7;
	for (const id of tokens) h = (h * 48271 + id) % 2147483647;
	const n = tokens.length;
	const last = n > from + 1 ? tokens[n - 1] * 5 + tokens[n - 2] : 0;
	for (let k = 0; k < 6; k++) {
		h = (h * 48271) % 2147483647;
		logits[65 + k] = 20 + (h % 1000) * 0.002;
	}
	logits[65 + (last % 6)] += 3;
	logits[ABC_END] = h % 40 === 0 ? 26 : 17;
};

/**
 * Networks that follow a script. The cache is the list of tokens fed to each set, and every
 * answer is made from it alone, so a token fed late, twice or to the wrong set, or a wrong guess
 * left in, changes the song.
 */
class Puppet implements YuE2Backend {
	readonly id = 'webgpu-gguf' as const;
	sets: number[][] = [];
	/** Rows each set was made for. */
	rows = 0;
	log: string[] = [];
	/** Scores planned so far: plan k follows scores[k - 1], the last one from then on. */
	plans = 0;
	/** The most rows set 0 ever held in the score stage, and its prompt's. */
	peak = 0;
	prompt = 0;
	constructor(
		private scores: Answer[],
		private music = 3
	) {}
	async init() {
		return { adapter: 'puppet', features: [], limits: {} };
	}
	async loadAR() {}
	async unloadAR() {}
	async loadNAR() {}
	async unloadNAR() {}
	async loadVAE() {}
	async unloadVAE() {}
	async kvConfigure(sets: number, rows: number) {
		while (this.sets.length < sets) this.sets.push([]);
		this.sets.length = sets;
		this.rows = rows;
	}
	kvLength(set: number) {
		return this.sets[set].length;
	}
	kvTrim(set: number, len: number) {
		if (len < this.sets[set].length) this.log.push(`trim ${set} to ${len}`);
		this.sets[set].length = Math.min(this.sets[set].length, len);
	}
	async kvCopy(src: number, dst: number) {
		this.sets[dst] = [...this.sets[src]];
	}
	async kvFree() {
		this.log.push('free');
		this.sets = [];
	}
	/** Feeds a token to a set and answers into out[at ..] (nothing when rows = 0). */
	protected feed(
		set: number,
		token: number,
		row0: number,
		rows: number,
		out: Float32Array,
		at = 0
	) {
		const tokens = this.sets[set];
		if (tokens.length >= this.rows) throw new Error(`KV set ${set} is full (${this.rows} rows)`);
		tokens.push(token);
		if (row0 === PHASES.abc.row0) this.peak = Math.max(this.peak, tokens.length);
		if (!rows) return;
		const logits = out.subarray(at, at + rows);
		if (row0 === PHASES.abc.row0) {
			const answer = this.scores[Math.min(this.plans, this.scores.length) - 1];
			answer(tokens, tokens.lastIndexOf(ABC_START) + 1, logits);
		} else {
			// depends on the set's whole contents
			const n = tokens.length - tokens.lastIndexOf(MUSIC_START) - 1;
			let sum = 0;
			for (const id of tokens) sum = (sum * 31 + id) % 32768;
			logits[(n < this.music ? CODEC_OFFSET + sum : MUSIC_END) - row0] = 90;
		}
	}
	async arForward(set: number, tokens: Int32Array, row0: number, rows: number) {
		if (row0 === PHASES.abc.row0 && set === 0) {
			this.plans++;
			this.prompt = tokens.length;
		}
		this.log.push(`read ${tokens.length} into ${set} at ${this.sets[set].length}`);
		const out = new Float32Array(rows);
		// only the last token's logits are asked for
		tokens.forEach((t, i) => this.feed(set, t, row0, i === tokens.length - 1 ? rows : 0, out));
		return out;
	}
	async arForwardBatch(tokens: Int32Array, sets: Int32Array, row0: number, rows: number) {
		this.log.push(`batch ${tokens.join(' ')} into ${sets.join(' ')} rows ${rows}`);
		const out = new Float32Array(tokens.length * rows);
		tokens.forEach((t, i) => this.feed(sets[i], t, row0, rows, out, i * rows));
		return out;
	}
	async narVelocity(x: Float32Array, _T: number, arLen: number, set: number) {
		const row = this.sets[set];
		expect(row.length).toBe(arLen);
		expect(row[arLen - 1]).toBe(MUSIC_END);
		return x.map((v, i) => v - (row[arLen - 2 - Math.floor(i / 64)] % 7));
	}
	async vaeDecode(latents: Float32Array, T: number) {
		return new Float32Array(2 * T * HOP).map((_, i) => latents[i % latents.length] * 0.1);
	}
	async dispose() {}
}

/** A puppet that also reads several tokens of a set in one forward. */
class EachPuppet extends Puppet {
	/** Tokens of each arForwardEach, in order. */
	reads: number[] = [];
	async arForwardEach(set: number, tokens: Int32Array, row0: number, rows: number) {
		expect(tokens.length).toBeGreaterThanOrEqual(1);
		expect(tokens.length).toBeLessThanOrEqual(EACH_MOST);
		// the score, one stream
		expect([set, row0]).toEqual([0, PHASES.abc.row0]);
		this.log.push(`each ${tokens.join(' ')} rows ${rows}`);
		this.reads.push(tokens.length);
		const out = new Float32Array(tokens.length * rows);
		tokens.forEach((t, i) => this.feed(set, t, row0, rows, out, i * rows));
		return out;
	}
}

const sel: Selection = {
	engine: 'webgpu-gguf',
	model: 'yue2-3b',
	weights: 'Q6_K',
	decoder: 'map-vae'
};

/** Greedy sampling, no guard: the scripts' tokens as they are. */
function request(over: Partial<GenerateRequest> = {}): GenerateRequest {
	const r = defaultRequest();
	r.abcSampling = { ...r.abcSampling, topK: 1, minTokens: 0, maxTokens: 400 };
	r.semanticSampling = { ...r.semanticSampling, topK: 1, minTokens: 0 };
	r.steps = 2;
	r.lmSeed = 7;
	r.seed = 11;
	r.scoreGuard = false;
	return { ...r, ...over };
}

/** What a plan leaves: its result or why it stopped, the cache, and all that was said on the way. */
interface Trace {
	ids: number[] | null;
	score: string;
	truncated: boolean;
	attempts: number;
	error: string;
	/** Set 0 at the end (empty once a failed plan freed the cache). */
	held: number[];
	said: string[];
	log: string[];
	/** Tokens of each arForwardEach. */
	reads: number[];
	/** The most rows the cache held, and the prompt's. */
	peak: number;
	prompt: number;
}

// every draw reads the score's whole window of logits: seconds on a busy machine
describe('guessed score tokens', { timeout: 60000 }, () => {
	let tok: Tokenizer;
	beforeAll(async () => {
		tok = new Tokenizer(await loadTiktoken());
	}, 60000);

	/**
	 * Plans on `backend`. `stopAt`: the run is cancelled when that many tokens have been told of,
	 * over all tries.
	 */
	async function plan(backend: Puppet, req: GenerateRequest, stopAt = Infinity): Promise<Trace> {
		const session = new Session(async () => backend);
		session.tokenizer = tok;
		const ctl = new AbortController();
		const said: string[] = [];
		let told = 0;
		let text = '';
		const emit = (e: PipelineEvent) => {
			// the score's text comes at times the clock picks: only its last state is compared
			if (e.type === 'score') text = e.text;
			else said.push(JSON.stringify(e));
			if (e.type === 'progress' && ++told === stopAt) ctl.abort(new Error('cancelled'));
		};
		const t: Trace = {
			ids: null,
			score: '',
			truncated: false,
			attempts: 0,
			error: '',
			held: [],
			said,
			log: backend.log,
			reads: backend instanceof EachPuppet ? backend.reads : [],
			peak: 0,
			prompt: 0
		};
		try {
			const p = await planScore(session, sel, req, emit, ctl.signal);
			t.ids = p.abcIds;
			t.score = p.score;
			t.truncated = p.truncated;
			t.attempts = p.attempts;
			expect(p.timings.score?.units).toBe(p.abcIds.length);
		} catch (e) {
			t.error = String(e);
		}
		// a stopped plan last told of its text when the clock had it
		if (!ctl.signal.aborted) said.push(`score: ${text}`);
		t.held = [...(backend.sets[0] ?? [])];
		t.peak = backend.peak;
		t.prompt = backend.prompt;
		return t;
	}

	/**
	 * Plans both ways, each on a backend of its own, and compares everything but the forwards.
	 * Gives the guessed plan's trace.
	 */
	async function both(scores: Answer[], req: GenerateRequest, stopAt = Infinity) {
		const exact = await plan(new EachPuppet(scores), { ...req, fast: false }, stopAt);
		const fast = await plan(new EachPuppet(scores), { ...req, fast: true }, stopAt);
		expect(fast.ids).toEqual(exact.ids);
		expect(fast.score).toBe(exact.score);
		expect([fast.truncated, fast.attempts, fast.error]).toEqual([
			exact.truncated,
			exact.attempts,
			exact.error
		]);
		expect(fast.held).toEqual(exact.held);
		expect(fast.said).toEqual(exact.said);
		// exact mode never reads ahead
		expect(exact.reads).toEqual([]);
		// guessed rows and all, the cache never held more than the stage sizes it for: the
		// prompt, the budget and the end token
		const made = fast.prompt + Math.ceil(req.abcSampling.maxTokens) + 1;
		expect(fast.peak).toBeLessThanOrEqual(made);
		expect(exact.peak).toBeLessThanOrEqual(made);
		if (fast.ids) expect(fast.held.at(-1)).toBe(ABC_END);
		else expect(fast.log.at(-1)).toBe('free');
		return { exact, fast };
	}

	/** Tokens guessed and of those the right ones, from the forwards of a plan made in one try. */
	function tally(t: Trace) {
		const sealing = t.truncated ? 2 : 1;
		const rows = t.reads.reduce((a, b) => a + b, 0);
		return {
			guessed: rows - sealing + 1 - t.reads.length,
			right: t.ids!.length + 1 - t.reads.length - (sealing - 1)
		};
	}

	it('makes the calls it always made in exact mode, and on an engine that cannot read ahead', async () => {
		const ids = [5, 6, 5, 6, 5, 6];
		const { rows } = PHASES.abc;
		const exact = await plan(new EachPuppet([spell(ids)]), request({ fast: false }));
		const plain = await plan(new Puppet([spell(ids)]), request({ fast: true }));
		const prompt = exact.held.length - ids.length - 1;
		const calls = [
			`read ${prompt} into 0 at 0`,
			...ids.map((id) => `batch ${id} into 0 rows ${rows}`),
			`batch ${ABC_END} into 0 rows 0`
		];
		expect(exact.log).toEqual(calls);
		expect(plain.log).toEqual(calls);
		expect(exact.ids).toEqual(ids);
		expect(plain.ids).toEqual(ids);
	});

	it('reads right guesses in one forward, each token still drawn from its own row', async () => {
		// a bar of four tokens, four times and a half
		const ids = Array.from({ length: 18 }, (_, i) => 1 + (i % 4));
		const { fast } = await both([spell(ids)], request());
		expect(fast.ids).toEqual(ids);
		const { rows } = PHASES.abc;
		expect(fast.log.slice(1)).toEqual([
			// nothing has come back yet: a token a forward
			`each 1 rows ${rows}`,
			`each 2 rows ${rows}`,
			`each 3 rows ${rows}`,
			`each 4 rows ${rows}`,
			`each 1 rows ${rows}`,
			// 1 2 came back: what followed them, as long as the repetition
			`each 2 3 4 rows ${rows}`,
			// then as long as a forward goes
			`each 1 2 3 4 rows ${rows}`,
			`each 1 2 3 4 rows ${rows}`,
			// the score ends where the guess goes on: its rows are dropped, the end token sealed
			`each 1 2 3 4 rows ${rows}`,
			`trim 0 to ${fast.held.length - 1}`,
			`each ${ABC_END} rows 0`
		]);
		expect(tally(fast)).toEqual({ guessed: 11, right: 9 });
	});

	it('drops the rows of wrong guesses, and those after the first wrong one', async () => {
		const ids = [1, 2, 3, 4, 8, 1, 2, 3, 5, 6, 1, 2, 9, 5, 6, 1, 2, 9, 5, 6];
		const { fast } = await both([spell(ids)], request());
		expect(fast.ids).toEqual(ids);
		const { rows } = PHASES.abc;
		const p = fast.held.indexOf(ABC_START) + 1;
		expect(fast.log.slice(1)).toEqual([
			...[1, 2, 3, 4, 8, 1].map((id) => `each ${id} rows ${rows}`),
			// after 1 2 came 3 4: the 3 is drawn, then a 5, and the 4's row goes
			`each 2 3 4 rows ${rows}`,
			`trim 0 to ${p + 8}`,
			...[5, 6, 1].map((id) => `each ${id} rows ${rows}`),
			// after the later 1 2 came 3 5: a 9 is drawn, and both rows go
			`each 2 3 5 rows ${rows}`,
			`trim 0 to ${p + 12}`,
			...[9, 5].map((id) => `each ${id} rows ${rows}`),
			// both right
			`each 6 1 2 rows ${rows}`,
			// two right, then the score ends
			`each 9 5 6 1 rows ${rows}`,
			`trim 0 to ${p + 20}`,
			`each ${ABC_END} rows 0`
		]);
		expect(tally(fast)).toEqual({ guessed: 9, right: 5 });
	});

	it('rests when its guesses do not pay', async () => {
		// 1 2 comes back in every bar, and goes on differently every time
		const ids = Array.from({ length: 300 }, (_, i) => (i % 3 === 2 ? 100 + i : 1 + (i % 3)));
		const { fast } = await both([spell(ids)], request());
		expect(fast.ids).toEqual(ids);
		const { guessed, right } = tally(fast);
		expect(guessed).toBeGreaterThan(0);
		expect(right).toBe(0);
		// a wrong guess of two tokens a bar would make 500 rows of it
		const rows = fast.reads.reduce((a, b) => a + b, 0);
		expect(rows).toBeLessThan(1.3 * ids.length);
	});

	it('ends where the score does, wherever the end token falls in a guess', async () => {
		const bar = [3, 4, 5, 6, 7];
		for (let n = 1; n <= 24; n++) {
			const ids = Array.from({ length: n }, (_, i) => bar[i % bar.length]);
			const { fast } = await both([spell(ids)], request());
			expect(fast.ids).toEqual(ids);
			expect(fast.truncated).toBe(false);
			expect(fast.reads.at(-1)).toBe(1);
		}
	});

	it('stops at the token budget, wherever it runs out: before, inside and after guesses', async () => {
		const bar = [3, 4, 5];
		const ids = Array.from({ length: 17 }, (_, i) => bar[i % bar.length]);
		let fewer = 0;
		for (let most = 1; most <= ids.length + 2; most++) {
			const req = request();
			req.abcSampling.maxTokens = most;
			const { fast } = await both([spell(ids)], req);
			expect(fast.ids).toEqual(ids.slice(0, most));
			expect(fast.truncated).toBe(most <= ids.length);
			// the budget's last token and the end token share the last forward
			expect(fast.reads.at(-1)).toBe(most <= ids.length ? 2 : 1);
			expect(fast.reads.length).toBeLessThanOrEqual(fast.ids!.length + 1);
			if (fast.reads.length < fast.ids!.length) fewer++;
			// no guess past the budget: the cache holds the prompt, the tokens and the end token
			const made = fast.held.indexOf(ABC_START) + 1 + Math.min(most, ids.length) + 1;
			expect(fast.held.length).toBe(made);
		}
		expect(fewer).toBeGreaterThan(8);
	});

	it('stops wherever it is told to, with the same tokens told of', async () => {
		const bar = [3, 4, 5, 6];
		const ids = Array.from({ length: 14 }, (_, i) => bar[i % bar.length]);
		let stopped = 0;
		for (let stopAt = 1; stopAt <= ids.length + 1; stopAt++) {
			const { fast } = await both([spell(ids)], request(), stopAt);
			if (stopAt <= ids.length) {
				expect(fast.error).toBe('Error: cancelled');
				expect(fast.said.filter((l) => l.includes('"progress"')).length).toBe(stopAt);
				stopped++;
			} else expect(fast.ids).toEqual(ids);
		}
		expect(stopped).toBe(ids.length);
	});

	it('plans again as exact mode does when the score guard refuses a score', async () => {
		const broken = tok.encode('K:C\nc4c4c4c4|c4c4c4c4|c4c4c4c4|c4c4c4c4|');
		const good = tok.encode('M:4/4\nK:C\nc4c4c4c4|c4c4c4c4|c4c4c4c4|');
		const scores = [spell(broken), spell(broken), spell(good)];
		const { exact, fast } = await both(scores, request({ scoreGuard: true, planRetries: 2 }));
		expect(fast.ids).toEqual(good);
		expect(fast.attempts).toBe(3);
		expect(fast.said.filter((l) => l.includes('Score guard')).length).toBe(2);
		const forwards = (t: Trace) => t.log.filter((l) => /^(each|batch)/.test(l)).length;
		expect(forwards(fast)).toBeLessThan(forwards(exact));
		// out of tries: the same error either way
		const failed = await both(scores, request({ scoreGuard: true, planRetries: 1 }));
		expect(failed.fast.error).toMatch(/score guard stopped the run/);
	});

	it('draws what exact mode draws when guesses are right by chance', async () => {
		let x = 20261224;
		let [written, forwards, guessed, right] = [0, 0, 0, 0];
		let [whole, cut, broken, stopped] = [0, 0, 0, 0];
		for (let round = 0; round < 20; round++) {
			const of: number[] = [];
			for (let i = 0; i < 8; i++) {
				x = (x * 48271) % 2147483647;
				of.push(x);
			}
			const most = 1 + (of[2] % 70);
			const req = request({
				lmSeed: of[0],
				scoreGuard: round % 2 === 1,
				planRetries: of[1] % 3
			});
			req.abcSampling = {
				...req.abcSampling,
				temperature: [0, 0.7, 1, 2][of[3] % 4],
				topK: [1, 4, 30][of[4] % 3],
				repetitionPenalty: [1, 1.005, 1.2][of[5] % 3],
				penaltyWindow: [1, 7, 100][of[6] % 3],
				minTokens: round % 3 === 0 ? Math.floor(most / 2) : 0,
				maxTokens: most
			};
			const stopAt = round % 4 < 2 ? Infinity : 1 + (of[7] % (most + 6));
			const { fast } = await both([toss], req, stopAt);
			if (fast.ids) {
				if (fast.truncated) cut++;
				else whole++;
				const t = tally(fast);
				written += fast.ids.length;
				forwards += fast.reads.length;
				guessed += t.guessed;
				right += t.right;
			} else if (fast.error === 'Error: cancelled') stopped++;
			else broken++;
		}
		// all of it happened, and guesses went both ways
		expect([whole, cut, broken, stopped].every((n) => n > 0)).toBe(true);
		expect(right).toBeGreaterThan(0);
		expect(right).toBeLessThan(guessed);
		expect(forwards).toBeLessThan(written);
	}, 120000);

	it('makes the same song, and guesses nothing in the music stage', async () => {
		const ids = tok.encode('M:4/4\nK:C\nc4d4|e4f4|c4d4|e4f4|c4d4|e4f4|c4d4|e4');
		const song = async (fast: boolean) => {
			const backend = new EachPuppet([spell(ids)], 12);
			const session = new Session(async () => backend);
			session.tokenizer = tok;
			// one stream in the music stage too
			const req = request({ fast, cfgScale: 1, cfgLyrics: null, scoreGuard: true });
			const result = await generate(session, sel, req, () => {});
			return { result, backend };
		};
		const exact = await song(false);
		const fast = await song(true);
		expect(fast.result.abcIds).toEqual(ids);
		expect(fast.result.abcIds).toEqual(exact.result.abcIds);
		expect(fast.result.score).toBe(exact.result.score);
		expect(fast.result.tokens).toEqual(exact.result.tokens);
		expect(fast.result.tokens.length).toBe(12);
		expect(fast.result.audio).toEqual(exact.result.audio);
		expect(exact.backend.reads).toEqual([]);
		// fewer forwards for the score (every arForwardEach is the score's: EachPuppet checks)
		expect(fast.backend.reads.length).toBeLessThan((3 * ids.length) / 4);
		// from the score on, the same calls
		const after = (log: string[]) => log.slice(log.findIndex((l) => l.includes(`${ABC_END} `)) + 1);
		expect(after(fast.backend.log)).toEqual(after(exact.backend.log));
		expect(after(fast.backend.log).some((l) => l.startsWith('batch'))).toBe(true);
	});
});
