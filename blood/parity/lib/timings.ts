// What `generate --timings` writes, and the same numbers read from the reference's log.

import type { Line } from './process.ts';

export interface TokenStage {
	/** Prompt and tokens together. */
	ms: number;
	/** The prompts of every stream. */
	prefill_ms: number;
	/** Tokens in the prompt of the first stream. */
	prompt: number;
	/** Tokens drawn, without the end token. */
	tokens: number;
	/** Sequences decoded side by side: 1, or 2 or 3 with guidance. */
	streams: number;
}

export interface Timings {
	/** Program start to the last file written. */
	total_ms: number;
	/** Reading weights: the AR half, the NAR half and the decoder. */
	load: { ms: number; music_ms: number; sound_ms: number; decoder_ms: number };
	/** Missing when no score was planned. Every plan counts, the refused ones too. */
	score?: TokenStage & { plans: number };
	/** Missing in a replay. */
	music?: TokenStage;
	sound: {
		/** The solver alone. */
		ms: number;
		/** In a replay, reading prompt and tokens into the cache; otherwise 0. */
		prefill_ms: number;
		steps: number;
		/** Velocity evaluations. */
		evaluations: number;
		frames: number;
		/** Each solver step. The first one includes whatever is set up on first use. */
		step_ms: number[];
	};
	decode: { ms: number; frames: number; tiles: number };
}

/** Reads the log of the reference's yue-synth. Missing stages throw: a silent 0 would look fast. */
export function parseReferenceLog(lines: Line[], totalMs: number): Timings {
	const find = (pattern: RegExp) => {
		const out: { at: number; m: RegExpExecArray }[] = [];
		for (const { at, text } of lines) {
			const m = pattern.exec(text);
			if (m) out.push({ at, m });
		}
		return out;
	};
	const need = <T>(value: T | undefined, what: string): T => {
		if (value === undefined) throw new Error(`the reference's log has no ${what}`);
		return value;
	};
	const sum = (pattern: RegExp) => find(pattern).reduce((s, { m }) => s + Number(m[1]), 0);

	const tokenStage = (label: string): (TokenStage & { plans: number }) | undefined => {
		const prefills = find(new RegExp(`^\\[AR\\] ${label} prefill: (\\d+) ms, .*batch=(\\d+)`));
		const ends = find(new RegExp(`^\\[AR\\] ${label}: (\\d+) tokens over`));
		if (!prefills.length) return undefined;
		if (ends.length !== prefills.length) throw new Error(`${label}: started but never finished`);
		const prompt = need(
			find(new RegExp(`^\\[AR\\] ${label} song 0: (\\d+) tokens prefilled`))[0],
			`${label} prompt`
		);
		const prefillMs = prefills.reduce((s, { m }) => s + Number(m[1]), 0);
		// The log rounds the loop's own time to 0.1 s; its first and last line are closer than that.
		const loopMs = ends.reduce((s, { at }, i) => s + at - prefills[i].at, 0);
		return {
			ms: prefillMs + loopMs,
			prefill_ms: prefillMs,
			prompt: Number(prompt.m[1]),
			tokens: ends.reduce((s, { m }) => s + Number(m[1]), 0),
			streams: Number(prefills[0].m[2]),
			plans: ends.length
		};
	};

	const music = tokenStage('Semantic');
	const load = {
		music_ms: sum(/^\[Store\] Load LM: (\d+) ms/),
		sound_ms: sum(/^\[Store\] Load NAR: (\d+) ms/),
		decoder_ms: sum(/^\[Store\] Load VAE: (\d+) ms/)
	};
	const solved = find(
		/^\[NAR\] Solved: T_lat=(\d+), 1 variations, (\d+) steps \(\w+, (\d+) network calls\), (\d+) ms/
	);
	if (solved.length !== 1) {
		throw new Error(`the reference solved ${solved.length} pieces: only whole songs are timed`);
	}
	const [, frames, steps, evaluations, soundMs] = solved[0].m.map(Number);
	const whole = find(/^\[VAE\] Decoded: .* (\d+) ms$/)[0];
	const tiled = find(/^\[VAE\] Tiled decode done: (\d+) tiles .* (\d+) ms$/)[0];
	const decode = need(tiled ?? whole, 'decode');
	const replayed = find(/^\[Pipeline\] Replay/).length > 0;
	const read = replayed ? find(/^\[Store\] Load LM/)[0] : undefined;
	const readEnd = replayed ? find(/^\[Store\] Unload LM/)[0] : undefined;
	return {
		total_ms: totalMs,
		load: { ms: load.music_ms + load.sound_ms + load.decoder_ms, ...load },
		score: tokenStage('Score'),
		music: music && {
			ms: music.ms,
			prefill_ms: music.prefill_ms,
			prompt: music.prompt,
			tokens: music.tokens,
			streams: music.streams
		},
		sound: {
			ms: soundMs,
			prefill_ms: read && readEnd ? readEnd.at - read.at : 0,
			steps,
			evaluations,
			frames,
			step_ms: find(/^\[NAR\] Step \d+\/\d+, (\d+) ms/).map(({ m }) => Number(m[1]))
		},
		decode: {
			ms: Number(tiled ? tiled.m[2] : decode.m[1]),
			frames,
			tiles: tiled ? Number(tiled.m[1]) : 1
		}
	};
}

const isNumber = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0;

/** Says what is wrong with a candidate's timings, or nothing. */
export function timingsProblem(t: Partial<Timings> | null): string | undefined {
	if (typeof t !== 'object' || t === null) return 'not an object';
	const wanted: [string, unknown][] = [
		['total_ms', t.total_ms],
		['load.ms', t.load?.ms],
		['load.music_ms', t.load?.music_ms],
		['load.sound_ms', t.load?.sound_ms],
		['load.decoder_ms', t.load?.decoder_ms],
		['sound.ms', t.sound?.ms],
		['sound.prefill_ms', t.sound?.prefill_ms],
		['sound.steps', t.sound?.steps],
		['sound.evaluations', t.sound?.evaluations],
		['sound.frames', t.sound?.frames],
		['decode.ms', t.decode?.ms],
		['decode.frames', t.decode?.frames],
		['decode.tiles', t.decode?.tiles]
	];
	for (const [name, stage] of [
		['score', t.score],
		['music', t.music]
	] as const) {
		if (!stage) continue;
		for (const key of ['ms', 'prefill_ms', 'prompt', 'tokens', 'streams'] as const) {
			wanted.push([`${name}.${key}`, stage[key]]);
		}
	}
	const bad = wanted.filter(([, value]) => !isNumber(value)).map(([name]) => name);
	if (!Array.isArray(t.sound?.step_ms) || t.sound.step_ms.length !== t.sound.steps) {
		bad.push('sound.step_ms (one number per step)');
	}
	return bad.length ? `missing or not a number: ${bad.join(', ')}` : undefined;
}

/** The counts that must not change whatever the kernels do: how much work each stage did. */
export function workDone(t: Timings): Record<string, number> {
	return {
		'score tokens': t.score?.tokens ?? 0,
		'music tokens': t.music?.tokens ?? 0,
		streams: t.music?.streams ?? 0,
		'solver steps': t.sound.steps,
		evaluations: t.sound.evaluations,
		frames: t.sound.frames
	};
}
