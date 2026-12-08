// The generation request, its presets and validation.

import type { DecoderId, ModelFamily } from './backend';
import type { Cot } from './prompt';
import type { SamplingParams } from './sampling';
import type { Solver } from './solver';
import { validateSampling } from './sampling';
import { SOLVERS } from './solver';

export interface GenerateRequest {
	style: string;
	lyrics: string;
	cot: Cot;
	/** A score of your own (ABC), sung as given instead of one the model writes (full/melody). */
	abc: string;
	/** Seconds asked: caps the music tokens at 25 a second; never raises them. */
	duration: number;
	/** Guidance of the music tokens. Exactly 1 turns guidance off; negative = protocol default. */
	cfgScale: number;
	/** The lyrics' own guidance. null or equal to cfgScale = single guidance. */
	cfgLyrics: number | null;
	abcSampling: SamplingParams;
	semanticSampling: SamplingParams;
	steps: number;
	solver: Solver;
	/** Seed of the score and the music tokens. */
	lmSeed: number;
	/** Seed of the sound's noise. */
	seed: number;
	/** A broken score (no key, no meter) stops the run, or is planned again plan_retries times. */
	scoreGuard: boolean;
	planRetries: number;
	/** Replay: music tokens (codec values 0..32767) to render again, skipping both AR stages. */
	semanticTokens?: number[];
	/**
	 * Fast mode (default on): the engine's faster kernels, which change float rounding only.
	 * false: the exact kernels, the same song as yue2.cpp / Ruach Studio for the same seeds.
	 */
	fast?: boolean;
}

export interface ModelSelection {
	engine: import('./backend').BackendId;
	model: ModelFamily;
	weights: string;
	decoder: DecoderId;
}

/** Ruach Studio's preset «Music · up to 8:00» (INFERENCE.md §5). */
export const RUACH_ABC: SamplingParams = {
	temperature: 0.98,
	topP: 0.95,
	topK: 50,
	repetitionPenalty: 1.005,
	penaltyWindow: 100,
	minTokens: 200,
	maxTokens: 6144
};
export const RUACH_SEMANTIC: SamplingParams = {
	temperature: 0.92,
	topP: 0.95,
	topK: 100,
	repetitionPenalty: 1.3,
	penaltyWindow: 100,
	minTokens: 750,
	maxTokens: 12000
};

/** m-a-p's own defaults (yue2_generation_config.json). */
export const MAP_ABC: SamplingParams = {
	temperature: 0.7,
	topP: 0.9,
	topK: 30,
	repetitionPenalty: 1.005,
	penaltyWindow: 100,
	minTokens: 32,
	maxTokens: 4096
};
export const MAP_SEMANTIC: SamplingParams = {
	temperature: 1.0,
	topP: 0.95,
	topK: 100,
	repetitionPenalty: 1.2,
	penaltyWindow: 50,
	minTokens: 200,
	maxTokens: 9000
};

export interface Preset {
	id: string;
	label: string;
	description: string;
	values: Pick<
		GenerateRequest,
		'cfgScale' | 'cfgLyrics' | 'abcSampling' | 'semanticSampling' | 'steps' | 'solver'
	>;
}

export const PRESETS: Preset[] = [
	{
		id: 'ruach',
		label: 'Ruach Studio · Music up to 8:00',
		description: 'The 4.6B authors’ preset: dual guidance 2.4 / 1.6, 48 multistep steps.',
		values: {
			cfgScale: 2.4,
			cfgLyrics: 1.6,
			abcSampling: RUACH_ABC,
			semanticSampling: RUACH_SEMANTIC,
			steps: 48,
			solver: 'multistep'
		}
	},
	{
		id: 'fast',
		label: 'Fast draft',
		description: 'Single guidance 2.0 (two streams), 24 multistep steps.',
		values: {
			cfgScale: 2.0,
			cfgLyrics: null,
			abcSampling: RUACH_ABC,
			semanticSampling: RUACH_SEMANTIC,
			steps: 24,
			solver: 'multistep'
		}
	},
	{
		id: 'map',
		label: 'm-a-p reference',
		description:
			'YuE2-3B’s own defaults: the protocol’s guidance (none with a score, 1.01 without), 32 midpoint steps.',
		values: {
			cfgScale: -1,
			cfgLyrics: null,
			abcSampling: MAP_ABC,
			semanticSampling: MAP_SEMANTIC,
			steps: 32,
			solver: 'midpoint'
		}
	}
];

export function defaultRequest(): GenerateRequest {
	return {
		style: 'English, indie folk, warm male vocal, acoustic guitar, cello, soft frame drum, 84 BPM',
		lyrics:
			'[Verse]\nI left the lamp burning by the open door\nThe wind came in and read the letters on the floor\n\n[Chorus]\nBreathe on me, breathe on me\nLike the morning on the sea\n',
		cot: 'full',
		abc: '',
		duration: 210,
		...structuredClone(PRESETS[0].values),
		lmSeed: -1,
		seed: -1,
		scoreGuard: true,
		planRetries: 2,
		fast: true
	};
}

const isSeed = (n: unknown) =>
	typeof n === 'number' && Number.isInteger(n) && n >= -1 && n <= Number.MAX_SAFE_INTEGER;

export function validateRequest(r: GenerateRequest): string | null {
	if (typeof r.style !== 'string' || typeof r.lyrics !== 'string' || typeof r.abc !== 'string')
		return 'The style, lyrics and score must be text.';
	if (!r.style.trim() && !r.lyrics.trim() && !r.semanticTokens?.length)
		return 'Write a style line, lyrics, or both.';
	if (!['full', 'melody', 'off'].includes(r.cot)) return 'Unknown score mode.';
	if (!SOLVERS.some((s) => s.id === r.solver)) return 'Unknown solver.';
	if (!(typeof r.duration === 'number' && r.duration >= 1 && r.duration <= 3600))
		return 'The length must be at least one second.';
	if (!(r.steps >= 1 && r.steps <= 200 && Number.isInteger(r.steps)))
		return 'Steps must be an integer from 1 to 200.';
	if (!(
		typeof r.cfgScale === 'number' &&
		((r.cfgScale > 0 && r.cfgScale <= 10) || r.cfgScale === -1)
	))
		return 'Guidance must be in (0, 10], or −1 for the protocol default.';
	if (
		r.cfgLyrics !== null &&
		!(typeof r.cfgLyrics === 'number' && r.cfgLyrics >= 0 && r.cfgLyrics <= 10)
	)
		return 'Lyrics guidance must be in [0, 10].';
	if (!isSeed(r.lmSeed) || !isSeed(r.seed))
		return 'Seeds must be whole numbers (−1 draws a new one).';
	if (r.fast !== undefined && typeof r.fast !== 'boolean') return 'Fast mode must be on or off.';
	if (!(Number.isInteger(r.planRetries) && r.planRetries >= 0 && r.planRetries <= 8))
		return 'Score retries must be a whole number from 0 to 8.';
	if (r.semanticTokens?.some((c) => !Number.isInteger(c) || c < 0 || c > 32767))
		return 'The music tokens to replay are not valid codec values (0–32767).';
	return (
		validateSampling(r.abcSampling, 'Score') ?? validateSampling(r.semanticSampling, 'Music token')
	);
}
