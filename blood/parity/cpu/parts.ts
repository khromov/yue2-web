// The parts of the CPU side that cpu.ts compares, the differences that are meant, and the mistakes it
// must catch.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, fileStamp, missingFiles, MODELS, ROOT, UserError } from '../lib/config.ts';
import { sha256 } from '../lib/inputs.ts';
import { run } from '../lib/process.ts';
import { WORK, type Mistake } from './build.ts';
import {
	audio,
	extractVocabulary,
	requests,
	scores,
	SCRIPTS,
	songRequests,
	texts,
	UNSUPPORTED,
	writeInputs,
	type Input
} from './inputs.ts';
import type { Accepted, Records } from './records.ts';

export interface Part {
	name: string;
	what: string;
	/** Why it can't run here, if it can't. */
	skip?: string;
	/** Processes to split each side into. */
	shards: number;
	/** The program of the reference and its arguments: or what it left behind when it ran. */
	reference: { program: string; args: string[] } | { records: () => Records };
	/** The arguments of the Blood program, which come after the part it does. */
	candidate: { part: string; args: string[] };
	inputs?: Input[];
	/** The reference's cases that count, when others are for another part. */
	only?: (name: string) => boolean;
	/** What of a result counts. */
	view?: (result: Buffer) => Buffer;
	accepted?: Accepted[];
}

const exactly = (want: string, got: string) => (reference: string, candidate: string) =>
	reference === want && candidate === got;

const REFUSED: Accepted[] = [
	...Object.keys(UNSUPPORTED).map((field) => ({
		of: field,
		why: "outside the port's scope: refused by name, as leaving it out would make another song",
		holds: (reference: string, candidate: string) =>
			reference.startsWith('{') && candidate === `REFUSED this engine does not support ${field}`
	})),
	{
		of: 'mp3',
		why: "outside the port's scope: refused by name, as leaving it out would make another song",
		holds: (reference, candidate) =>
			reference.includes('"mp3"') &&
			candidate === 'REFUSED output_format must be wav16, wav24 or wav32'
	},
	{
		of: 'unknown solver',
		why: 'the engine takes any name it does not know for midpoint: the port says so instead',
		holds: (reference, candidate) =>
			reference.includes('"rk4"') &&
			candidate === 'REFUSED solver must be multistep, midpoint, heun or euler'
	},
	{
		of: 'unknown score mode',
		why: 'the engine refuses it too, but only when the run begins',
		holds: (reference, candidate) =>
			reference.includes('"half"') && candidate === 'REFUSED cot must be full, melody or off'
	}
];

const ODD_BYTES: Accepted = {
	of: (reference) => !Buffer.from(reference.toString('utf8')).equals(reference),
	why: 'the value shown is not UTF-8, or is cut inside a character: U+FFFD there, not the odd bytes',
	// Both are read with U+FFFD for what is not UTF-8, so nothing may be left
	holds: (reference, candidate) => reference === candidate
};

const NOT_A_NUMBER: Accepted = {
	of: 'a penalty that makes a NaN',
	why: 'the engine passes the code over, or reads out of bounds when it is the first: the port stops',
	holds: (reference, candidate) =>
		reference.startsWith('token ') && candidate === 'refused at step 800\n'
};

const SONGS: Accepted[] = [
	...['a replay of no codes', 'a replay that a NUL begins'].map((of) => ({
		of,
		why: 'the engine stops without giving a reason: the port gives one',
		holds: exactly('ERROR \n', 'ERROR semantic_tokens holds no music token\n')
	})),
	{
		of: 'no steps',
		why: 'worded for a port without batches',
		holds: exactly(
			'ERROR steps and batch sizes must be positive\n',
			'ERROR steps must be positive\n'
		)
	},
	{
		of: 'a plan of a replay',
		why: 'the engine makes an empty song of plan_only with semantic_tokens: the port refuses',
		holds: (reference, candidate) =>
			reference.startsWith('score 0 bytes') &&
			reference.includes('\ntokens 0 ') &&
			candidate === "ERROR plan_only writes a score, and semantic_tokens replays one's music\n"
	},
	{
		of: 'kept codes past a window',
		why: 'the engine goes on in pieces: the port makes one window, and refuses in the words the engine has for a budget',
		holds: (reference, candidate) =>
			/^tokens 124\d\d /m.test(reference) &&
			/^ERROR the 12400 kept frames leave nothing of the budget of 12\d\d\d\n/.test(candidate)
	},
	{
		of: 'a replay longer than a window',
		why: 'the engine solves it in pieces and joins them: the port cuts it to one window and says so, as the web app does',
		holds: (reference, candidate) => {
			const frames = (result: string) => Number(/^tokens (\d+) /m.exec(result)?.[1]);
			const pieces = reference.match(/^forward set 0 at /gm)?.length ?? 0;
			const window = Number(
				/^velocity of (\d+) frames over (\d+) of \2 rows/m.exec(candidate)?.[1]
			);
			return (
				frames(reference) === 12400 &&
				pieces === 2 &&
				frames(candidate) === window &&
				window < 12400 &&
				window > 12000 &&
				candidate.includes('\ntruncated 1,')
			);
		}
	}
];

/** A result without the log of the calls, which fast mode makes fewer of. */
const withoutCalls = (result: Buffer) =>
	Buffer.from(
		result
			.toString('latin1')
			.split('\n')
			.filter((line) => !/^(forward|step|each|velocity|load) /.test(line))
			.join('\n'),
		'latin1'
	);

interface Golden {
	name: string;
	dir: string;
	argv: string[];
}

/** What the reference has made for parity.ts, if it has: real logits, and whole songs. */
function goldens(): Golden[] {
	const dir = join(CACHE, 'goldens');
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.sort()
		.map((d) => join(dir, d))
		.filter((d) => existsSync(join(d, 'meta.json')))
		.map((d) => {
			const meta = JSON.parse(readFileSync(join(d, 'meta.json'), 'utf8')) as {
				case: string;
				argv: string[];
			};
			return { name: meta.case, dir: d, argv: meta.argv };
		});
}

const NO_GOLDENS = 'the reference has made none yet: bun blood/parity/parity.ts makes them';

/** The request a song was made from, with the flags that won over it. */
function requestOf({ argv, name }: Golden): string {
	const flag = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
	const path = flag('--request');
	if (!path || !existsSync(path)) throw new UserError(`${name} has lost its request`);
	const request = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
	for (const [f, field] of [
		['--duration', 'duration'],
		['--steps', 'steps'],
		['--seed', 'seed'],
		['--lm-seed', 'lm_seed']
	]) {
		const value = flag(f);
		if (value !== undefined) request[field] = Number(value);
	}
	return JSON.stringify(request);
}

/** The prompts' lengths from the engine's log, and the replay it wrote. */
function songRecords(songs: Golden[]): Records {
	return new Map(
		songs.map(({ dir }, i) => {
			const log = readFileSync(join(dir, 'log.txt'), 'utf8');
			const prompt = (label: string) =>
				[
					...log.matchAll(new RegExp(`\\[AR\\] ${label} song 0: (\\d+) tokens prefilled`, 'g'))
				][0]?.[1];
			const lines = [
				...(prompt('Score') ? [`score prompt ${prompt('Score')}\n`] : []),
				...(prompt('Semantic') ? [`music prompt ${prompt('Semantic')}\n`] : [])
			];
			const replay = readFileSync(join(dir, 'song.json'));
			return [String(i), Buffer.concat([Buffer.from(lines.join('')), replay])];
		})
	);
}

export async function makeParts(
	quick: boolean,
	reference: (name: string) => string
): Promise<Part[]> {
	const dir = join(WORK, quick ? 'inputs-quick' : 'inputs');
	mkdirSync(dir, { recursive: true });
	const file = (name: string) => join(dir, name);
	const tier = (few: number, all: number) => (quick ? few : all);
	const save = (name: string, inputs: Input[]) => {
		writeInputs(file(name), inputs);
		return inputs;
	};

	// Both models have the same vocabulary. Their files are only read for it.
	const model = Object.values(MODELS).find((m) => !missingFiles([m.backbone]).length);
	if (!model) {
		throw new UserError(
			`The vocabulary comes from a model file: ${MODELS['3b'].backbone} is missing`
		);
	}
	const vocabulary = join(WORK, `vocabulary-${sha256(fileStamp(model.backbone)).slice(0, 12)}`);
	if (!existsSync(`${vocabulary}.merges`)) extractVocabulary(model.backbone, vocabulary);
	const tiktoken = [
		process.env.QWEN_TIKTOKEN,
		join(ROOT, '../yue2-models/m-a-p/YuE2-3B/qwen.tiktoken'),
		join(ROOT, 'node_modules/.cache/yue2/qwen.tiktoken')
	].find((path): path is string => path !== undefined && existsSync(path));

	const textInputs = save('texts', texts(tier(700, 6000)));
	const requestInputs = save('requests', requests(tier(500, 3000)));
	const ownCases = file('own-scores');
	const emitted = await run([reference('guard'), ownCases, 'cases']);
	if (emitted.code !== 0) throw new UserError('The guard has not written its own cases');
	const own = readFileSync(ownCases);
	const scoreInputs: Input[] = [];
	for (let at = 0; at < own.length;) {
		const end = own.indexOf(0, at);
		scoreInputs.push({ data: own.subarray(at, end) });
		at = end + 1;
	}
	scoreInputs.push(...SCRIPTS.map((s) => ({ data: Buffer.from(s) })));
	const allScores = save('scores', scores(scoreInputs, tier(2000, 12000)));
	const songInputs = save('songs', songRequests(tier(60, 500)));
	save(
		'scripts',
		SCRIPTS.map((s) => ({ data: Buffer.from(s) }))
	);
	const audioFiles = audio().map((x, i) => {
		const path = file(`audio-${i}.f32`);
		writeFileSync(path, new Uint8Array(x.buffer));
		return path;
	});

	const made = goldens();
	const logits = made
		.filter(({ name }) => name.startsWith('lm-'))
		.flatMap(({ dir }) =>
			readdirSync(dir)
				.filter((f) => f.endsWith('_logits.bin'))
				.map((f) => join(dir, f))
		)
		.slice(0, tier(4, 40));
	const songs = made.filter(({ dir }) => existsSync(join(dir, 'song.json')));
	const songFiles = songs.flatMap((s, i) => {
		const path = file(`song-${i}.json`);
		writeFileSync(path, requestOf(s));
		return [path, join(s.dir, 'score.abc'), join(s.dir, 'tokens.csv')];
	});

	const pipeline = {
		program: 'pipeline',
		args: [model.backbone, file('scripts'), file('songs')]
	};
	const withoutDecodes = (name: string) => !name.startsWith('decode');
	const both = (program: string, args: string[]) => ({
		reference: { program, args },
		candidate: { part: program, args }
	});
	return [
		{
			name: 'sampler',
			what: 'guidance, candidates and draw on random logits, a fifth with tied scores',
			shards: tier(8, 16),
			...both('sample', [String(tier(3000, 60000))]),
			accepted: [NOT_A_NUMBER]
		},
		{
			name: 'sampler, real',
			what: `draws on ${logits.length} sets of the model's own logits`,
			skip: logits.length ? undefined : NO_GOLDENS,
			shards: tier(2, 8),
			...both('logits', [String(tier(100, 800)), ...logits])
		},
		{
			name: 'sound',
			what: 'noise, the four solvers, time and frame features',
			shards: tier(2, 6),
			...both('solve', [String(tier(80, 400))])
		},
		{
			name: 'tokenizer',
			what: 'NFC, split and merges with the vocabulary of the GGUF; decoding',
			shards: tier(4, 16),
			reference: {
				program: 'tokenizer',
				args: [model.backbone, file('texts'), String(tier(500, 3000))]
			},
			candidate: {
				part: 'tokenizer',
				args: [vocabulary, file('texts'), String(tier(500, 3000))]
			},
			inputs: textInputs
		},
		{
			name: 'tokenizer, tiktoken',
			what: 'the same texts with the vocabulary of qwen.tiktoken',
			skip: tiktoken ? undefined : 'no qwen.tiktoken: QWEN_TIKTOKEN can name one',
			shards: tier(4, 16),
			reference: {
				program: 'tokenizer',
				args: [model.backbone, file('texts'), String(tier(500, 3000))]
			},
			candidate: { part: 'tokenizer', args: [tiktoken ?? '', file('texts'), '0'] },
			inputs: textInputs,
			only: withoutDecodes
		},
		{
			name: 'request',
			what: 'request JSON read and written back as a replay; floats as text',
			shards: tier(2, 4),
			...both('request', [file('requests'), String(tier(20000, 300000))]),
			inputs: requestInputs,
			accepted: REFUSED
		},
		{
			name: 'score guard',
			what: 'verdict, length, floor and mended header',
			shards: tier(1, 4),
			...both('guard', [file('scores')]),
			inputs: allScores,
			accepted: [ODD_BYTES]
		},
		{
			name: 'wav',
			what: 'whole files in the three formats',
			shards: 2,
			...both('wav', audioFiles)
		},
		{
			name: 'pipeline',
			what: 'whole runs on stand-in networks: every call in order, and all a song leaves',
			shards: tier(6, 16),
			reference: pipeline,
			candidate: { part: 'pipeline', args: [vocabulary, file('scripts'), file('songs')] },
			inputs: songInputs,
			accepted: SONGS
		},
		{
			name: 'pipeline, fast',
			what: "fast mode's shortcuts: the same songs from fewer calls",
			shards: tier(6, 16),
			reference: pipeline,
			candidate: { part: 'pipeline', args: [vocabulary, file('scripts'), file('songs'), 'fast'] },
			inputs: songInputs,
			view: withoutCalls,
			accepted: SONGS.map((a) => (a.of === 'a replay longer than a window' ? CUT_REPLAY : a))
		},
		{
			name: 'finished songs',
			what: 'prompt lengths and replays of songs the engine has made',
			skip: songs.length ? undefined : NO_GOLDENS,
			shards: 1,
			reference: { records: () => songRecords(songs) },
			candidate: { part: 'songs', args: [vocabulary, ...songFiles] }
		}
	];
}

const CUT_REPLAY: Accepted = {
	of: 'a replay longer than a window',
	why: 'cut to one window, as in exact mode',
	holds: (reference, candidate) =>
		reference.includes('\ntokens 12400 ') && candidate.includes('\ntruncated 1,')
};

/** `a * b + c` in one rounding where the reference's compiler takes two, and in two where it takes one. */
const otherwise = (a: string, b: string, c: string) =>
	process.platform === 'darwin' ? `(${a}) * (${b}) + ${c}` : `std.simd.f32x4.fma(${a}, ${b}, ${c})`;

export const MISTAKES: Mistake[] = [
	{
		name: 'ties',
		part: 'sampler',
		file: 'sampling.blood',
		from: 'if tied { s.reorder_ties(n, k, threshold, w) }',
		to: 'if tied && n == 0 { s.reorder_ties(n, k, threshold, w) }'
	},
	{
		name: 'guidance-rounding',
		part: 'sampler',
		file: 'guidance.blood',
		from: 'std.simd.f32x4.store_slice(mul_add_x4(g, c - u, u), mut out, i)',
		to: `std.simd.f32x4.store_slice(${otherwise('g', 'c - u', 'u')}, mut out, i)`
	},
	{
		name: 'penalty-window',
		part: 'sampler',
		file: 'sampling.blood',
		from: 'let window: u64 = sampling.penalty_window.to_u64()',
		to: 'let window: u64 = sampling.penalty_window.to_u64() + 1'
	},
	{
		name: 'solver-rounding',
		part: 'sound',
		file: 'solver.blood',
		from: 'std.simd.f32x4.store_slice(mul_add_x4(mixed, h, std.simd.f32x4.load_slice(x, i)), mut x, i)',
		to: `std.simd.f32x4.store_slice(${otherwise('mixed', 'h', 'std.simd.f32x4.load_slice(x, i)')}, mut x, i)`
	},
	{
		name: 'heun-last-step',
		part: 'sound',
		file: 'solver.blood',
		from: 'if step + 1 == steps {',
		to: 'if step == steps {'
	},
	{
		name: 'noise-tail',
		part: 'sound',
		file: 'noise.blood',
		from: 'if n % 16 != 0 {',
		to: 'if n % 16 > 8 {'
	},
	{
		name: 'merge-order',
		part: 'tokenizer',
		file: 'tokenizer.blood',
		from: 'if joins[i] < best {',
		to: 'if joins[i] <= best {'
	},
	{
		name: 'composition',
		part: 'tokenizer',
		file: 'unicode.blood',
		from: 'if fit != 0 && (last_class < class || last_class == 0) {',
		to: 'if fit != 0 {'
	},
	{
		name: 'float-text',
		part: 'request',
		file: 'replay.blood',
		from: '} else if point > -6 && point <= 21 {',
		to: '} else if point > -5 && point <= 21 {'
	},
	{
		name: 'tempo-digits',
		part: 'score guard',
		file: 'score_guard.blood',
		from: 'if speed is .Some(v) && tempo(v, 2).is_none() {',
		to: 'if speed is .Some(v) && tempo(v, 1).is_none() {'
	},
	{
		name: 'full-scale',
		part: 'wav',
		file: 'wav.blood',
		from: 'if peak <= 1.0 { 1.0 } else { 1.0 / peak }',
		to: 'if peak <= 1.001 { 1.0 } else { 1.0 / peak }'
	},
	{
		name: 'unsealed-cache',
		part: 'pipeline',
		file: 'pipeline.blood',
		from: 'if tokens.len() == budget { owed = .Some(2) }',
		to: 'if tokens.len() == budget { owed = .Some(1) }'
	},
	{
		name: 'kept-out-of-the-floor',
		part: 'pipeline',
		file: 'pipeline.blood',
		from: 's.min_tokens = std.num.clamp(s.min_tokens - kept.to_i32(), 1, s.max_tokens)',
		to: 's.min_tokens = std.num.clamp(s.min_tokens, 1, s.max_tokens)'
	},
	{
		name: 'signed-codes',
		part: 'pipeline',
		file: 'request.blood',
		from: "if at < s.len() && (s[at] == '-' || s[at] == '+') { at += 1 }",
		to: "if at < s.len() && s[at] == '-' { at += 1 }"
	},
	{
		name: 'retry-seed',
		part: 'pipeline',
		file: 'score_guard.blood',
		from: '{ seed.wrapping_add(attempt) }',
		to: '{ seed.wrapping_add(attempt * 2) }'
	},
	{
		name: 'stale-prefix',
		part: 'pipeline, fast',
		file: 'pipeline.blood',
		from: 'while kept < most && w.held[kept] == prompt[kept] { kept += 1 }',
		to: 'kept = most'
	},
	{
		name: 'wrong-guess-kept',
		part: 'pipeline, fast',
		file: 'pipeline.blood',
		from: 'if right < guessed { Backend.kv_trim(0, start + fed) }',
		to: 'if right + 1 < guessed { Backend.kv_trim(0, start + fed) }'
	},
	{
		name: 'answer-to-another-guess',
		part: 'pipeline, fast',
		file: 'pipeline.blood',
		from: 'let token = w.draw(1, right, streams, s, tokens, tokens.len(), phase, seed)?',
		to: 'let token = w.draw(1, std.num.min(right, 5), streams, s, tokens, tokens.len(), phase, seed)?'
	},
	{
		name: 'one-draw-for-a-guess',
		part: 'pipeline, fast',
		file: 'pipeline.blood',
		from: 'let token = w.draw(1, right, streams, s, tokens, tokens.len(), phase, seed)?',
		to: 'let token = w.draw(1, right, streams, s, tokens, tokens.len() - right, phase, seed)?'
	},
	{
		name: 'guess-past-the-budget',
		part: 'pipeline, fast',
		file: 'pipeline.blood',
		from: 'std.num.min(EACH_MOST - 1, budget - tokens.len() - 1)',
		to: 'EACH_MOST - 1'
	}
];
