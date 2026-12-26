// The parity cases. Each one is a command of the contract, picked for a path through the reference:
// `why` says which.

import { MODELS, fileStamp, missingFiles, type Model, type ModelId } from './config.ts';
import type { Invocation } from './contract.ts';
import { codecValues, latents, MUSIC_END, noise, promptIds, sha256, store } from './inputs.ts';
import { LINUX } from './machine.ts';
import { LATENT_DIM } from './outputs.ts';

export interface Case {
	name: string;
	stage: 'lm' | 'nar' | 'vae' | 'song';
	model: ModelId;
	/** Also in the --quick tier. */
	quick: boolean;
	why: string;
	/** The engine has to refuse this one: say this on stderr, exit with an error, write no song. */
	refused?: string;
	/** The model files it reads. */
	files: (keyof Pick<Model, 'backbone' | 'vae'>)[];
	/** Writes the inputs. `out` names an output file. */
	plan(out: (name: string) => string): { invocation: Invocation; inputs: string[] };
}

export const VERSES = `[Verse]
I left the lamp burning by the open door
The wind came in and read the letters on the floor

[Chorus]
Breathe on me, breathe on me
Like the morning on the sea
`;

const SCORE = `X:1
T:
M:4/4
L:1/16
Q:1/4=84
V: Vocal clef=treble name="Vocal Melody" snm="Vocal"
V: Ins clef=treble name="Ins Melody" snm="Inst."
K:Dm
% verse
V: Vocal
"Dm"z8z2F2E2DA,-|"F"A,2z6C2CC3A,A,|"Bb"G,G,G,G,z12|"Dm"z16|
V: Ins
D8z8|Z3|
`;

export const STYLE =
	'English, indie folk, warm male vocal, acoustic guitar, cello, soft frame drum, 84 BPM';

export interface SongRequest {
	style: string;
	lyrics: string;
	cot?: 'full' | 'melody' | 'off';
	abc?: string;
	duration?: number;
	steps?: number;
	solver?: 'heun' | 'midpoint' | 'multistep' | 'euler';
	seed?: number;
	lm_seed?: number;
	cfg_scale?: number;
	cfg_lyrics?: number;
	semantic_tokens?: string;
	semantic_keep?: string;
	plan_retries?: number;
	abc_sampling?: Record<string, number>;
	semantic_sampling?: Record<string, number>;
	output_format: 'wav16';
}

/** The sampling settings of the app's own test request (tools/webgpu-gguf/e2e-request.json). */
export const ABC_SAMPLING = {
	temperature: 0.7,
	top_p: 0.9,
	top_k: 30,
	repetition_penalty: 1.005,
	penalty_window: 100,
	min_tokens: 32,
	max_tokens: 4096
};
export const MUSIC_SAMPLING = {
	temperature: 1.0,
	top_p: 0.95,
	top_k: 100,
	repetition_penalty: 1.2,
	penalty_window: 50,
	min_tokens: 200,
	max_tokens: 9000
};

export function request(changes: Partial<SongRequest>): SongRequest {
	return {
		style: STYLE,
		lyrics: VERSES,
		cot: 'full',
		duration: 10,
		steps: 32,
		solver: 'heun',
		seed: 42,
		lm_seed: 42,
		cfg_scale: 1,
		abc_sampling: ABC_SAMPLING,
		semantic_sampling: MUSIC_SAMPLING,
		output_format: 'wav16',
		...changes
	};
}

type Tier = 'quick' | 'full';

/** `prefills`: tokens each stream reads before the shared decode step. */
function lm(name: string, model: ModelId, tier: Tier, prefills: number[], why: string): Case {
	return {
		name: `lm-${name}-${model}`,
		stage: 'lm',
		model,
		quick: tier === 'quick',
		why: `${prefills.length} stream${prefills.length > 1 ? 's' : ''} of ${prefills.join(', ')}: ${why}`,
		files: ['backbone'],
		plan(out) {
			// One id more than the prefill: the last id of each stream is the one decoded.
			const seqs = prefills.map((n, i) => promptIds(1000 * n + i, n + 1).join(' '));
			const ids = store(`${name}.txt`, seqs.join(' / ') + '\n');
			return {
				invocation: {
					command: 'probe lm',
					model: MODELS[model].backbone,
					ids: ids.path,
					out: out('lm')
				},
				inputs: [ids.hash]
			};
		}
	};
}

function nar(
	name: string,
	model: ModelId,
	tier: Tier,
	shape: { prefix: number; frames: number; at: { rawT: number } | { steps: number } },
	why: string
): Case {
	const { prefix, frames, at } = shape;
	const keys = prefix + frames + 2;
	return {
		name: `nar-${name}-${model}`,
		stage: 'nar',
		model,
		quick: tier === 'quick',
		why: `${frames + 2} rows over ${keys} keys (${keys % 64 ? 'not ' : ''}a multiple of 64): ${why}`,
		files: ['backbone'],
		plan(out) {
			const seq = promptIds(7000 + prefix, prefix);
			seq[prefix - 1] = MUSIC_END;
			const ids = store(`${name}-ids.i32`, Int32Array.from(seq));
			const x = store(`${name}-x.f32`, noise(8000 + frames, frames * LATENT_DIM));
			return {
				invocation: {
					command: 'probe nar',
					model: MODELS[model].backbone,
					ids: ids.path,
					x: x.path,
					frames,
					at: 'rawT' in at ? at : { steps: at.steps, solver: 'midpoint' },
					out: out('v.f32')
				},
				inputs: [ids.hash, x.hash]
			};
		}
	};
}

function vae(name: string, model: ModelId, tier: Tier, frames: number, why: string): Case {
	return {
		name: `vae-${name}-${model}`,
		stage: 'vae',
		model,
		quick: tier === 'quick',
		why: `${frames} frames: ${why}`,
		files: ['vae'],
		plan(out) {
			const input = store(`${name}-latents.f32`, latents(9000 + frames, frames, LATENT_DIM));
			return {
				invocation: {
					command: 'probe vae',
					vae: MODELS[model].vae,
					latents: input.path,
					frames,
					out: out('audio.f32')
				},
				inputs: [input.hash]
			};
		}
	};
}

function song(
	name: string,
	model: ModelId,
	tier: Tier,
	body: SongRequest,
	why: string,
	options: {
		flags?: { duration?: number; steps?: number; seed?: number; lmSeed?: number };
		refused?: string;
	} = {}
): Case {
	return {
		name: `song-${name}-${model}`,
		stage: 'song',
		model,
		quick: tier === 'quick',
		why,
		refused: options.refused,
		files: ['backbone', 'vae'],
		plan(out) {
			const file = store(`${name}.json`, JSON.stringify(body, null, '\t') + '\n');
			return {
				invocation: {
					command: 'generate',
					model: MODELS[model].backbone,
					vae: MODELS[model].vae,
					request: file.path,
					out: out('song.wav'),
					tokens: out('tokens.csv'),
					latent: out('latents.f32'),
					score: out('score.abc'),
					timings: out('timings.json'),
					...options.flags
				},
				inputs: [file.hash]
			};
		}
	};
}

/** Tokens to replay: 2 s of them. */
const REPLAY = codecValues(77, 50).join(',');
/** The start of a song, to go on from. */
const KEEP = codecValues(79, 40).join(',');
const replay = (solver: SongRequest['solver'], steps: number) =>
	request({ cot: 'off', semantic_tokens: REPLAY, solver, steps });

/**
 * Where ggml's Vulkan backend changes its kernel and the cases below, picked for Metal, are not on both
 * sides already (ggml-vulkan.cpp: ggml_vk_mul_mat, the tile selector, ggml_vk_guess_split_k,
 * ggml_vk_flash_attn). The decoder's products run on the processor there (tinyBLAS in ggml-cpu).
 */
const VULKAN_CASES: Case[] = (['3b', '4.6b'] as const).flatMap((m): Case[] => {
	const at = { rawT: 0.8473 };
	return [
		lm('columns', m, 'full', [2, 3, 4], 'a matrix-by-vector shader for each number of rows'),
		lm('columns-more', m, 'full', [5, 6, 7], 'the same; from 5 rows on it takes 4 weight rows'),
		lm('tiles', m, 'full', [32, 33, 64], 'products split over their inner size, and the first not'),
		lm('tiles-large', m, 'full', [65, 128, 129], 'the large tiles, whole and not'),
		lm('mask', m, 'full', [768, 769], 'from 1,024 keys on the mask is summed up first'),
		nar('rows8', m, 'full', { prefix: 57, frames: 6, at }, 'heads grouped, products by vectors'),
		nar('rows9', m, 'full', { prefix: 57, frames: 7, at }, 'the first rows after both'),
		nar('rows32-even', m, 'full', { prefix: 96, frames: 30, at }, 'the most rows of small tiles'),
		nar('rows33', m, 'full', { prefix: 96, frames: 31, at }, 'one more'),
		nar('rows64', m, 'full', { prefix: 97, frames: 62, at }, 'the most rows of medium tiles'),
		nar('rows65', m, 'full', { prefix: 97, frames: 63, at }, 'one more'),
		nar('keys1023', m, 'full', { prefix: 895, frames: 126, at }, 'one key short of a summed mask'),
		nar('keys1024-even', m, 'full', { prefix: 896, frames: 126, at }, 'the fewest keys with one'),
		nar('keys1025', m, 'full', { prefix: 897, frames: 126, at }, 'the same, and loads that clamp'),
		// The processor's product has another way for numbers of rows that four does not divide.
		vae('frames49', m, 'full', 49, 'one row more than a multiple of four'),
		vae('frames51', m, 'full', 51, 'three more'),
		vae('frames52', m, 'full', 52, 'a multiple of four')
	];
});

export const CASES: Case[] = [
	...(LINUX ? VULKAN_CASES : []),
	// The kernels ggml picks change with the number of rows a forward has: one row (matrix by
	// vector), up to 8 and up to 16 (few-row kernels), more (matrix by matrix); attention changes at
	// 20 rows and at 97. The cache window grows in steps of 256 rows.
	...(['3b', '4.6b'] as const).flatMap((m): Case[] => [
		lm('few', m, m === '3b' ? 'quick' : 'full', [1, 8, 9], 'one row, and both few-row kernels'),
		lm('short', m, 'full', [10, 16, 17], 'the most rows of the few-row kernels, and one more'),
		lm('attention', m, 'full', [19, 20], 'the last rows of vector attention, the first after it'),
		lm('tensor', m, 'full', [96, 97], 'both sides of tensor attention'),
		lm('window', m, 'full', [255, 256, 257], 'the cache window grows inside the prefill and after'),
		lm('solo', m, 'full', [500], 'a song without guidance'),
		lm('guided', m, 'full', [2300, 504], 'a song with guidance'),
		lm('dual', m, m === '3b' ? 'quick' : 'full', [2300, 2210, 504], 'a song with dual guidance')
	]),

	nar(
		'vector',
		'3b',
		'full',
		{ prefix: 110, frames: 17, at: { rawT: 0.8473 } },
		'vector attention'
	),
	nar(
		'vector-even',
		'3b',
		'full',
		{ prefix: 109, frames: 17, at: { rawT: 0.8473 } },
		'vector attention, no padded keys'
	),
	nar(
		'rows20',
		'3b',
		'full',
		{ prefix: 109, frames: 18, at: { rawT: 0.8473 } },
		'the fewest rows of matrix attention'
	),
	nar(
		'rows20-even',
		'3b',
		'full',
		{ prefix: 108, frames: 18, at: { rawT: 0.8473 } },
		'the same, no padded keys'
	),
	nar(
		'rows96-even',
		'3b',
		'full',
		{ prefix: 96, frames: 94, at: { rawT: 0.8473 } },
		'one row short of tensor attention'
	),
	nar(
		'rows97-even',
		'3b',
		'quick',
		{ prefix: 95, frames: 95, at: { rawT: 0.8473 } },
		'the fewest rows of tensor attention'
	),
	nar(
		'rows97',
		'3b',
		'full',
		{ prefix: 96, frames: 95, at: { rawT: 0.8473 } },
		'as many rows, but padded keys: matrix attention'
	),
	nar(
		'rows128-even',
		'3b',
		'full',
		{ prefix: 64, frames: 126, at: { rawT: 0.8473 } },
		'whole tiles of 128 rows in the matrix products'
	),
	...(['3b', '4.6b'] as const).flatMap((m): Case[] => [
		nar(
			'small',
			m,
			m === '3b' ? 'quick' : 'full',
			{ prefix: 95, frames: 50, at: { rawT: 0.8473 } },
			'2 s of sound'
		),
		nar('large', m, 'full', { prefix: 1705, frames: 1100, at: { rawT: -1.3863 } }, '44 s of sound'),
		nar(
			'large-even',
			m,
			'full',
			{ prefix: 1714, frames: 1100, at: { rawT: -1.3863 } },
			'44 s of sound, tensor attention'
		),
		nar('solve', m, 'full', { prefix: 95, frames: 50, at: { steps: 4 } }, '4 midpoint steps')
	]),
	nar('start', '3b', 'full', { prefix: 95, frames: 50, at: { rawT: 20 } }, 't = 1, clamped'),
	nar('end', '3b', 'full', { prefix: 95, frames: 50, at: { rawT: -20 } }, 't = 0, clamped'),

	...(['3b', '4.6b'] as const).flatMap((m): Case[] => [
		vae('short', m, m === '3b' ? 'quick' : 'full', 50, 'one short tile'),
		vae('full-tile', m, 'full', 512, 'exactly one whole tile'),
		vae('last-frame', m, 'full', 513, 'a second tile with one frame of its own'),
		vae('tiled', m, 'full', 1300, '3 tiles, 2 seams')
	]),

	song(
		'flags',
		'3b',
		'quick',
		request({ abc: SCORE, seed: 1, lm_seed: 1, duration: 60, steps: 50 }),
		'2 s to a supplied score; the flags override the request; a seed past 32 bits',
		{ flags: { duration: 2, steps: 4, seed: 1099511627783, lmSeed: 1099511627783 } }
	),
	...(['multistep', 'midpoint', 'heun', 'euler'] as const).map((solver) =>
		song(
			`replay-${solver}`,
			'3b',
			solver === 'multistep' ? 'quick' : 'full',
			replay(solver, 4),
			`the ${solver} solver, 4 steps on 2 s of supplied tokens`
		)
	),
	song(
		'melody',
		'3b',
		'full',
		request({ cot: 'melody', duration: 2, steps: 2 }),
		'melody mode: the model plans a score without chords'
	),
	song(
		'off',
		'3b',
		'full',
		request({
			cot: 'off',
			duration: 3,
			steps: 3,
			style: 'svensk visa, цимбали, 90 BPM 🎻',
			lyrics:
				'[Verse]\nÄngen står i blom, så skön\nСонце сіло за горою\n風が歌う, naïve café — “hush” 🌙\n'
		}),
		'no score; text that is hard on the tokenizer'
	),
	song(
		'guided',
		'3b',
		'full',
		request({ abc: SCORE, duration: 3, steps: 2, cfg_scale: 2.4 }),
		'guidance: two streams'
	),
	song(
		'dual',
		'3b',
		'full',
		request({ abc: SCORE, duration: 4, steps: 2, cfg_scale: 2.4, cfg_lyrics: 1.6 }),
		'dual guidance: three streams'
	),
	song(
		'keep',
		'3b',
		'quick',
		request({ abc: SCORE, semantic_keep: KEEP, duration: 4, steps: 2 }),
		'music that goes on from 1.6 s of kept tokens'
	),
	song(
		'keep-dual',
		'3b',
		'full',
		request({
			abc: SCORE,
			semantic_keep: KEEP,
			duration: 4,
			steps: 2,
			cfg_scale: 2.4,
			cfg_lyrics: 1.6
		}),
		'the same in three streams'
	),
	song(
		'keep-off',
		'3b',
		'full',
		request({
			cot: 'off',
			semantic_keep: KEEP,
			duration: 6,
			steps: 2,
			cfg_scale: 2.4,
			semantic_sampling: { ...MUSIC_SAMPLING, min_tokens: 30 }
		}),
		'the same without a score, in two streams, past the floor: the model may end it'
	),
	song(
		'keep-all',
		'3b',
		'full',
		request({ abc: SCORE, semantic_keep: KEEP, duration: 1.64, steps: 1 }),
		'kept tokens that leave room for one more',
		{ refused: 'the 40 kept frames leave nothing of the budget of 41' }
	),
	song(
		'defaults',
		'3b',
		'full',
		{ style: STYLE, lyrics: VERSES, output_format: 'wav16' },
		'a request that says next to nothing: the defaults of the engine',
		{ flags: { duration: 2, steps: 2, seed: 5, lmSeed: 5 } }
	),
	song(
		'refused',
		'3b',
		'full',
		request({
			duration: 2,
			steps: 2,
			plan_retries: 1,
			abc_sampling: { ...ABC_SAMPLING, max_tokens: 4, min_tokens: 1 }
		}),
		'a plan cut before its header is whole, twice: the score guard refuses it',
		{ refused: 'no key line (K:); no meter (M:); no note length (L:)' }
	),
	song(
		'replan',
		'3b',
		'full',
		request({
			duration: 2,
			steps: 1,
			lm_seed: 1,
			plan_retries: 8,
			abc_sampling: {
				...ABC_SAMPLING,
				temperature: 1.6,
				top_p: 1,
				top_k: 1000,
				min_tokens: 1,
				max_tokens: 160
			}
		}),
		'a wild plan the score guard refuses, and the next seed planning one it takes'
	),
	song('10s', '3b', 'full', request({}), '10 s, planned, 32 heun steps'),
	song(
		'replay-10s',
		'3b',
		'full',
		request({ abc: SCORE, semantic_tokens: codecValues(78, 250).join(',') }),
		'10 s of supplied tokens to a supplied score, 32 heun steps'
	),
	song('10s', '4.6b', 'full', request({}), '10 s, planned, 32 heun steps'),
	song(
		'dual',
		'4.6b',
		'full',
		request({ duration: 4, steps: 2, cfg_scale: 2.4, cfg_lyrics: 1.6 }),
		'dual guidance on a planned score'
	),
	song(
		'keep',
		'4.6b',
		'full',
		request({ semantic_keep: KEEP, duration: 4, steps: 2, cfg_scale: 1.6, cfg_lyrics: 2.5 }),
		'music that goes on from kept tokens, to a planned score, in three streams'
	),
	song('off', '4.6b', 'full', request({ cot: 'off', duration: 2, steps: 2 }), 'no score'),
	song('replay-multistep', '4.6b', 'full', replay('multistep', 4), 'multistep on supplied tokens')
];

/** Cases by name: `only` is a comma separated list of parts of names, * for anything. */
export function select(options: { quick?: boolean; only?: string }): Case[] {
	let cases = options.quick ? CASES.filter((c) => c.quick) : CASES;
	const parts = options.only?.split(',').filter(Boolean) ?? [];
	if (parts.length) {
		const patterns = parts.map(
			(p) =>
				new RegExp(
					p
						.split('*')
						.map((s) => s.replace(/[\\^$.+?()[\]{}|]/g, '\\$&'))
						.join('.*')
				)
		);
		cases = cases.filter((c) => patterns.some((p) => p.test(c.name)));
	}
	return cases;
}

/** The files a case needs and the machine does not have. */
export const missingModels = (c: Case) => missingFiles(c.files.map((f) => MODELS[c.model][f]));

/** What decides a case's output, on the command line and in its files, without any local path. */
export function caseHash(c: Case): string {
	const { invocation, inputs } = c.plan((name) => name);
	const model = MODELS[c.model];
	const shape = JSON.stringify(invocation, (key, value: unknown) =>
		// Paths differ between machines and carry no meaning; the inputs are in as hashes.
		typeof value === 'string' && value.startsWith('/') ? key : value
	);
	const files = c.files.map((f) => fileStamp(model[f]));
	return sha256(JSON.stringify([shape, inputs, files]));
}
