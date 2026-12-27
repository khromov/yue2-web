import { beforeAll, describe, expect, it } from 'vitest';
import { CODEC_OFFSET, HOP, LATENT_DIM, MUSIC_END, MUSIC_START, PHASES } from './constants';
import { renderSound, writeMusic } from './edit';
import type { GuidanceSpan, MusicJob, RenderJob, RenderWindow } from './edit-types';
import { Session, generate, soundRoom, type PipelineEvent, type Selection } from './pipeline';
import { buildLyriclessIds, buildNegativeIds, buildPromptIds } from './prompt';
import { defaultRequest, type GenerateRequest } from './request';
import { torchRandn } from './rng';
import { distribution, draw } from './sampling';
import { SOLVERS } from './solver';
import { HashBackend, loadTiktoken } from './test-utils';
import { Tokenizer } from './tokenizer';

const SCORE = 'X:1\nL:1/8\nM:4/4\nK:C\n"C" C2 E2 G2 c2 | "G" B4 G4 |]\n';
const selection: Selection = {
	engine: 'webgpu-gguf',
	model: 'yue2-3b',
	weights: 'Q6_K',
	decoder: 'map-vae'
};

function request(over: Partial<GenerateRequest> = {}): GenerateRequest {
	const r = defaultRequest();
	return {
		...r,
		style: 'folk, warm voice, cello',
		lyrics: '[Verse]\nOne line\nAnother line\n',
		abc: SCORE,
		duration: 3,
		cfgScale: 2.4,
		cfgLyrics: 1.6,
		semanticSampling: { ...r.semanticSampling, minTokens: 0 },
		steps: 6,
		lmSeed: 7,
		seed: 11,
		...over
	};
}

let tok: Tokenizer;
beforeAll(async () => {
	tok = new Tokenizer(await loadTiktoken());
}, 60000);

function sessionOn(backend: HashBackend) {
	const s = new Session(async () => backend);
	s.tokenizer = tok;
	return s;
}
const quiet = () => {};
const encode = (t: string) => tok.encode(t);
const codes = (n: number, from = 0) =>
	Array.from({ length: n }, (_, i) => ((from + i) * 7919 + 13) % 32768);

const music = (job: Partial<MusicJob>, backend = new HashBackend(), signal?: AbortSignal) =>
	writeMusic(sessionOn(backend), { selection, request: request(), ...job }, quiet, signal);
const render = (job: Partial<RenderJob>, backend = new HashBackend(), signal?: AbortSignal) =>
	renderSound(
		sessionOn(backend),
		{ selection, request: request(), tokens: codes(400), ...job },
		quiet,
		signal
	);

/** What the first new tokens must be, drawn step by step from streams written out by hand. */
function expected(
	count: number,
	{ keep = [] as number[], without = [] as [GenerateRequest, number][] },
	guidance: (frame: number) => [number, number]
) {
	const req = request();
	const engine = new HashBackend();
	const { row0, rows } = PHASES.semantic;
	const ids = encode(SCORE);
	const kept = keep.map((c) => c + CODEC_OFFSET);
	const drawn: number[] = [];
	const read = (prompt: number[]) => engine.logits([...prompt, ...kept, ...drawn], row0, rows);
	for (let step = 0; step < count; step++) {
		const c = read(buildPromptIds(encode, 'full', req.style, req.lyrics, ids));
		const u = read(buildNegativeIds(encode, 'full', ids));
		const s = read(buildLyriclessIds(encode, 'full', req.style, ids));
		const [style, lyrics] = guidance(keep.length + step).map(Math.fround);
		// one scale for both is the two-stream sum, whatever other spans need
		const l = c.map((v, k) =>
			style === lyrics
				? u[k] + style * (v - u[k])
				: u[k] + style * (s[k] - u[k]) + lyrics * (v - s[k])
		);
		for (const [r, weight] of without) {
			const w = read(buildPromptIds(encode, 'full', r.style, r.lyrics, ids));
			l.forEach((v, k) => (l[k] = v + Math.fround(weight) * (c[k] - w[k])));
		}
		// a stage of its own: the draw counts from 0 and the penalty hears the new tokens alone
		drawn.push(draw(distribution(l, req.semanticSampling, drawn, step, 'semantic'), 7, step));
	}
	return drawn.map((t) => t - CODEC_OFFSET);
}

describe('writeMusic', () => {
	it('writes the tokens generate writes when nothing is kept', async () => {
		for (const over of [{}, { cfgLyrics: null }, { cfgScale: 1, cfgLyrics: null }]) {
			const song = await generate(sessionOn(new HashBackend(50)), selection, request(over), quiet);
			const r = await music({ request: request(over) }, new HashBackend(50));
			expect(song.tokens.length).toBe(50);
			expect(r).toMatchObject({ tokens: song.tokens, kept: 0, lmSeed: 7, truncated: false });
		}
		// ids that a server could not tell are the text's own, and not those of an empty score
		const song = await generate(sessionOn(new HashBackend(50)), selection, request(), quiet);
		const none = await generate(
			sessionOn(new HashBackend(50)),
			selection,
			request(),
			quiet,
			undefined,
			{ abcIds: [] }
		);
		expect([none.abcIds, none.tokens]).toEqual([encode(SCORE), song.tokens]);
		// and stops where generate does
		const cut = await music({});
		expect(cut).toMatchObject({ truncated: true });
		expect(cut.tokens.length).toBe(75);
	});

	it('goes on from kept tokens by the C++ engine’s rule', async () => {
		const keep = codes(30);
		const r = await music({ keep });
		expect(r.kept).toBe(30);
		expect(r.tokens.slice(0, 30)).toEqual(keep);
		// the budget counts the kept ones
		expect(r.tokens.length).toBe(75);
		expect(r.tokens.slice(30, 40)).toEqual(expected(10, { keep }, () => [2.4, 1.6]));
	});

	it('counts the kept tokens in the floor, and writes one at least', async () => {
		const floor = (minTokens: number) =>
			request({ semanticSampling: { ...request().semanticSampling, minTokens } });
		// an engine that would end at once
		const eager = () => new HashBackend(0);
		const lengths = [];
		for (const [min, kept] of [
			[40, 30],
			[20, 30],
			[40, 0]
		])
			lengths.push(
				(await music({ request: floor(min), keep: codes(kept) }, eager())).tokens.length
			);
		expect(lengths).toEqual([40, 31, 40]);
	});

	it('refuses kept tokens that fill the length asked, and loads nothing for it', async () => {
		const backend = new HashBackend();
		await expect(music({ keep: codes(74) }, backend)).rejects.toThrow(
			/no room .* first 74 music frames: ask for a longer song \(now 75 frames\), or keep less/
		);
		expect(backend.calls).not.toContain('loadAR');
		expect((await music({ keep: codes(73) })).tokens.length).toBe(75);
	});

	it('names the limits that the kept tokens fill, and only those', async () => {
		const keep = codes(60);
		const asked = (duration: number, maxTokens: number, over: Partial<GenerateRequest> = {}) =>
			request({
				duration,
				semanticSampling: { ...request().semanticSampling, minTokens: 0, maxTokens },
				...over
			});
		const refusal = (request: GenerateRequest, kept = keep) =>
			music({ request, keep: kept }).then(
				() => null,
				(e: Error) => e.message
			);
		// a longer song would not help: the sampling's own maximum is what is full
		const capped = await refusal(asked(60, 50));
		expect(capped).toMatch(/raise the maximum of music tokens \(now 50\), or keep less/);
		expect(capped).not.toMatch(/longer/);
		// nor would either alone here
		expect(await refusal(asked(2, 40))).toMatch(
			/a longer song \(now 50 frames\) and raise the maximum of music tokens \(now 40\), or/
		);
		// and what was named is enough
		expect(await refusal(asked(60, 62))).toBeNull();
		expect(await refusal(asked(62 / 25, 62))).toBeNull();

		// one window of the sound stage beside a long text: nothing to raise
		const long = asked(3600, 24000, { lyrics: 'la la la la\n'.repeat(3000) });
		const prompt = buildPromptIds(encode, 'full', long.style, long.lyrics, encode(SCORE));
		const room = soundRoom(prompt.length);
		const past = await refusal(long, codes(room - 1));
		expect(past).toMatch(new RegExp(`a song can hold ${room}\\. Keep less of it\\.$`));
		expect(past).not.toMatch(/longer|raise/);
	});

	it('changes the guidance at a span’s frame, counted from the song’s start', async () => {
		const guidance: GuidanceSpan[] = [
			{ from: 0, cfgScale: 2.4, cfgLyrics: 1.6 },
			{ from: 34, cfgScale: 3, cfgLyrics: null },
			{ from: 37, cfgScale: 1.2, cfgLyrics: 2.8 }
		];
		const keep = codes(30);
		const r = await music({ keep, guidance });
		const at = (frame: number): [number, number] =>
			frame < 34 ? [2.4, 1.6] : frame < 37 ? [3, 3] : [1.2, 2.8];
		expect(r.tokens.slice(30, 40)).toEqual(expected(10, { keep }, at));
		// the spans matter here: without them other tokens follow frame 34
		expect(r.tokens).not.toEqual((await music({ keep })).tokens);
	});

	it('mixes a span from its own streams, whatever the others need', async () => {
		const own = buildPromptIds(encode, 'full', request().style, request().lyrics, encode(SCORE));
		/** Streams without the words so loud that adding and taking them away again loses the rest. */
		class Loud extends HashBackend {
			override logits(ids: number[], row0: number, rows: number) {
				const l = super.logits(ids, row0, rows);
				const without = ids.lastIndexOf(MUSIC_START) + 1 < own.length;
				return without ? l.map((v) => v * 1e20) : l;
			}
		}
		const none = { cfgScale: 1, cfgLyrics: null };
		const alone = await music({ request: request(none) }, new Loud());
		const guidance = [
			{ from: 0, ...none },
			{ from: 60, cfgScale: 2, cfgLyrics: 1 }
		];
		const r = await music({ guidance }, new Loud());
		expect(r.tokens.slice(0, 60)).toEqual(alone.tokens.slice(0, 60));
		expect(r.tokens.slice(60)).not.toEqual(alone.tokens.slice(60));
	});

	it('decodes the streams the spans with new tokens need, no more', async () => {
		const none = { cfgScale: 1, cfgLyrics: null };
		const one = { cfgScale: 2, cfgLyrics: null };
		const two = { cfgScale: 2, cfgLyrics: 1 };
		const sets = async (guidance: GuidanceSpan[], keep: number[] = []) => {
			const backend = new HashBackend();
			await music({ guidance, keep }, backend);
			return backend.calls.find((c) => c.startsWith('kvConfigure'));
		};
		expect(await sets([{ from: 0, ...none }])).toBe('kvConfigure(1)');
		expect(
			await sets([
				{ from: 0, ...none },
				{ from: 9, ...one }
			])
		).toBe('kvConfigure(2)');
		const late = [
			{ from: 0, ...two },
			{ from: 20, ...one }
		];
		expect(await sets(late)).toBe('kvConfigure(3)');
		// all of the first span is kept
		expect(await sets(late, codes(20))).toBe('kvConfigure(2)');
		expect(await sets(late, codes(19))).toBe('kvConfigure(3)');
	});

	it('nor any for spans after the last token there is room for, and writes the same without', async () => {
		const guidance = [
			{ from: 0, cfgScale: 1, cfgLyrics: null },
			{ from: 100, cfgScale: 2, cfgLyrics: 1 }
		];
		const semanticSampling = { ...defaultRequest().semanticSampling, maxTokens: 10, minTokens: 0 };
		const run = async (keep: number[], spans: GuidanceSpan[]) => {
			const backend = new HashBackend();
			const sampling = { ...semanticSampling, maxTokens: 10 + keep.length };
			const over = { duration: 480, semanticSampling: sampling };
			const { tokens } = await music({ guidance: spans, keep, request: request(over) }, backend);
			return { tokens, sets: backend.calls.find((c) => c.startsWith('kvConfigure')) };
		};
		const short = await run([], guidance);
		expect(short).toEqual({ ...(await run([], guidance.slice(0, 1))), sets: 'kvConfigure(1)' });
		expect(short.tokens).toHaveLength(10);
		expect((await run(codes(90), guidance)).sets).toBe('kvConfigure(1)');
		expect((await run(codes(91), guidance)).sets).toBe('kvConfigure(3)');
	});

	it('nor any for spans past the end of the sound window, whatever length was asked for', async () => {
		const req = request({
			duration: 3600,
			semanticSampling: { ...defaultRequest().semanticSampling, maxTokens: 24000, minTokens: 0 }
		});
		const ids = encode(SCORE);
		const room = soundRoom(buildPromptIds(encode, req.cot, req.style, req.lyrics, ids).length);
		const run = async (from: number) => {
			const backend = new HashBackend();
			const guidance = [
				{ from: 0, cfgScale: 1, cfgLyrics: null },
				{ from, cfgScale: 2, cfgLyrics: 1 }
			];
			const { tokens } = await music({ request: req, keep: codes(room - 5), guidance }, backend);
			expect(tokens).toHaveLength(room);
			return backend.calls.find((c) => c.startsWith('kvConfigure'));
		};
		expect(await run(room)).toBe('kvConfigure(1)');
		expect(await run(room - 1)).toBe('kvConfigure(3)');
	});

	it('emphasises a tag and a line by streams whose prompts lack them', async () => {
		const backend = new HashBackend();
		const r = await music(
			{
				emphasis: [
					{ kind: 'tag', text: 'warm voice', weight: 1.5 },
					{ kind: 'line', text: 'Another line', weight: -0.7 },
					{ kind: 'tag', text: 'folk', weight: 0 }
				]
			},
			backend
		);
		const without: [GenerateRequest, number][] = [
			[request({ style: 'folk, cello' }), 1.5],
			[request({ lyrics: '[Verse]\nOne line\n' }), -0.7]
		];
		expect(r.tokens.slice(0, 8)).toEqual(expected(8, { without }, () => [2.4, 1.6]));
		// none for a weight of 0
		expect(backend.calls).toContain('kvConfigure(5)');
	});

	it('emphasises an unguided song too', async () => {
		const plain = request({ cfgScale: 1, cfgLyrics: null });
		const backend = new HashBackend();
		const emphasis = [{ kind: 'tag' as const, text: 'cello', weight: 2 }];
		const r = await music({ request: plain, emphasis }, backend);
		expect(backend.calls).toContain('kvConfigure(2)');
		const logits = (style: string) =>
			backend.logits(
				buildPromptIds(encode, 'full', style, plain.lyrics, encode(SCORE)),
				PHASES.semantic.row0,
				PHASES.semantic.rows
			);
		const [c, w] = [logits(plain.style), logits('folk, warm voice')];
		const l = c.map((v, k) => v + 2 * (v - w[k]));
		const first = draw(distribution(l, plain.semanticSampling, [], 0, 'semantic'), 7, 0);
		expect(r.tokens[0]).toBe(first - CODEC_OFFSET);
	});

	it('takes a score’s own ids, and draws a seed when none is given', async () => {
		// the same text in other tokens, as a model may write it
		const abcIds = [...SCORE].flatMap(encode);
		const own = await music({ abcIds }, new HashBackend(20));
		expect(own.tokens).not.toEqual((await music({}, new HashBackend(20))).tokens);

		const drawn = await music({ request: request({ lmSeed: -1 }) }, new HashBackend(20));
		expect(drawn.lmSeed).toBeGreaterThanOrEqual(0);
		const again = request({ lmSeed: drawn.lmSeed });
		expect((await music({ request: again }, new HashBackend(20))).tokens).toEqual(drawn.tokens);
	});

	it('frees the cache when it is done and when it is cancelled', async () => {
		const done = new HashBackend(20);
		await music({}, done);
		expect(done.calls.at(-1)).toBe('kvFree');
		expect(done.calls).not.toContain('loadNAR');

		const backend = new HashBackend();
		const stop = new AbortController();
		const run = writeMusic(
			sessionOn(backend),
			{ selection, request: request(), keep: codes(10) },
			(e: PipelineEvent) => {
				if (e.type === 'progress' && e.done === 5) stop.abort();
			},
			stop.signal
		);
		await expect(run).rejects.toThrow(/aborted/);
		expect(backend.calls.at(-1)).toBe('kvFree');
	});
});

describe('renderSound', () => {
	/** The song's latents and sound, painted whole. */
	const whole = (tokens = codes(400), over: Partial<GenerateRequest> = {}) =>
		render({ tokens, request: request(over) });

	it('paints a whole song as a replay does, bit for bit', async () => {
		for (const over of [{}, { solver: 'heun' as const, abc: '' }]) {
			const tokens = codes(130);
			const replay = await generate(
				sessionOn(new HashBackend()),
				selection,
				request({ ...over, semanticTokens: tokens }),
				quiet
			);
			const r = await whole(tokens, over);
			expect(r.latents).toEqual(replay.latents);
			expect(r.audio).toEqual(replay.audio);
			expect(r).toMatchObject({ audioFrom: 0, audioFrames: 130, seed: 11 });
		}
	});

	it('reads the window as a short song, from the whole song’s noise', async () => {
		const backend = new HashBackend();
		const tokens = codes(400);
		await render({ tokens, window: { from: 100, to: 140, margin: 90 } }, backend);
		const prompt = buildPromptIds(encode, 'full', request().style, request().lyrics, encode(SCORE));
		const { x, T, t, ids } = backend.nar[0];
		expect(T).toBe(220);
		expect(t).toBe(1);
		expect(ids).toEqual([
			...prompt,
			...tokens.slice(10, 230).map((c) => c + CODEC_OFFSET),
			MUSIC_END
		]);
		const noise = torchRandn(11, 400 * LATENT_DIM);
		expect(x).toEqual(noise.slice(10 * LATENT_DIM, 230 * LATENT_DIM));
	});

	it('keeps known margins on their straight path, under every solver', async () => {
		const window = { from: 60, to: 80, margin: 30 };
		const song = torchRandn(5, 400 * LATENT_DIM);
		const noise = torchRandn(11, 400 * LATENT_DIM);
		// what is in the window is ignored, whatever it is
		const known = song.slice(30 * LATENT_DIM, 110 * LATENT_DIM).fill(NaN, 30 * 64, 50 * 64);
		for (const { id: solver } of SOLVERS) {
			const backend = new HashBackend();
			const r = await render(
				{ request: request({ solver }), window: { ...window, known } },
				backend
			);
			let furthest = 0;
			for (const { x, t } of backend.nar)
				for (let i = 0; i < x.length; i++) {
					const frame = 30 + Math.floor(i / LATENT_DIM);
					if (frame >= 60 && frame < 80) continue;
					const at = 30 * LATENT_DIM + i;
					// the time the network is told, back on the grid (the shift is 1)
					furthest = Math.max(furthest, Math.abs(x[i] - (t * noise[at] + (1 - t) * song[at])));
				}
			expect(furthest).toBeLessThan(1e-5);
			expect(backend.nar.length).toBeGreaterThan(5);
			// the decoder gets them as they were, to the bit, around the new ones
			const d = backend.decoded!;
			expect(d.slice(0, 30 * LATENT_DIM)).toEqual(known.slice(0, 30 * LATENT_DIM));
			expect(d.slice(50 * LATENT_DIM)).toEqual(known.slice(50 * LATENT_DIM));
			expect(d.slice(30 * LATENT_DIM, 50 * LATENT_DIM)).toEqual(r.latents);
			expect(r.latents.length).toBe(20 * LATENT_DIM);
			expect(r.latents.every(Number.isFinite)).toBe(true);
		}
	});

	it('gives the sound the whole song would have with the new latents in it', async () => {
		const tokens = codes(400);
		const old = await whole(tokens);
		// the first frames, some in the middle, the last ones, and everything
		for (const [from, to] of [
			[0, 40],
			[10, 30],
			[180, 230],
			[375, 390],
			[350, 400],
			[0, 400]
		]) {
			const lo = Math.max(0, from - 150);
			const hi = Math.min(400, to + 150);
			const known = old.latents.slice(lo * LATENT_DIM, hi * LATENT_DIM);
			const r = await render({
				tokens: tokens.with(from, 1),
				window: { from, to, margin: 150, known }
			});
			expect(r.audioFrom).toBe(Math.max(0, from - 25));
			expect(r.audioFrom + r.audioFrames).toBe(Math.min(400, to + 25));
			const spliced = old.latents.slice();
			spliced.set(r.latents, from * LATENT_DIM);
			expect(spliced).not.toEqual(old.latents);
			const all = await new HashBackend().vaeDecode(spliced, 400);
			const cut = (channel: number) =>
				all.slice(
					(channel * 400 + r.audioFrom) * HOP,
					(channel * 400 + r.audioFrom + r.audioFrames) * HOP
				);
			expect(r.audio.slice(0, r.audioFrames * HOP)).toEqual(cut(0));
			expect(r.audio.slice(r.audioFrames * HOP)).toEqual(cut(1));
		}
	});

	it('gives no sound past a margin shorter than the crossfade’s second', async () => {
		const spans = [];
		for (const w of [
			{ from: 100, to: 120, margin: 10 },
			{ from: 100, to: 120, margin: 0 },
			{ from: 5, to: 399, margin: 10 }
		] satisfies RenderWindow[]) {
			const r = await render({ window: w });
			expect(r.audio.length).toBe(2 * r.audioFrames * HOP);
			expect(r.latents.length).toBe((w.to - w.from) * LATENT_DIM);
			spans.push([r.audioFrom, r.audioFrom + r.audioFrames]);
		}
		expect(spans).toEqual([
			[90, 130],
			[100, 120],
			[0, 400]
		]);
	});

	it('refuses what one window of the sound stage cannot hold, before it loads', async () => {
		const backend = new HashBackend();
		const tokens = codes(12500);
		await expect(render({ tokens }, backend)).rejects.toThrow(/12500 frames.*a stretch at a time/);
		await expect(render({ tokens, window: { from: 10, to: 12400 } }, backend)).rejects.toThrow(
			/its margins hold 12500 frames/
		);
		expect(backend.calls).not.toContain('loadAR');
		// a stretch of it is fine
		const r = await render({ tokens, window: { from: 12470, to: 12500, margin: 20 } });
		expect(r.audioFrames).toBe(50);
	});

	it('stops when its signal fires, and says what is wrong with a job', async () => {
		const stop = new AbortController();
		const backend = new HashBackend();
		const run = renderSound(
			sessionOn(backend),
			{ selection, request: request(), tokens: codes(50) },
			(e) => {
				if (e.type === 'progress' && e.stage === 'sound') stop.abort();
			},
			stop.signal
		);
		await expect(run).rejects.toThrow(/aborted/);
		expect(backend.nar.length).toBe(1);
		expect(backend.calls.at(-1)).toBe('kvFree');
		await expect(render({ tokens: [] })).rejects.toThrow(/missing or not valid codec values/);
	});
});
