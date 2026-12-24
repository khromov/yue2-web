// The benchmark's songs, and what its numbers are made of.

import { ABC_SAMPLING, MUSIC_SAMPLING, request, type SongRequest } from './cases.ts';
import type { ModelId } from './config.ts';
import { disturbed, type Disturbance, type IdleCheck, type LIMIT } from './idle.ts';
import type { Timings } from './timings.ts';
import type { Work } from './work.ts';

const SONG = `[Verse]
I left the lamp burning by the open door
The wind came in and read the letters on the floor
Every word you wrote me lifted like a leaf
And settled on the table in the shape of my belief

[Chorus]
Breathe on me, breathe on me
Like the morning on the sea
Carry what I cannot hold
Turn the silver into gold

[Verse]
I walked the river road until the houses ended
Counting all the fences that my father mended
The water kept on talking in a language I once knew
And every other sentence had a corner shaped like you

[Chorus]
Breathe on me, breathe on me
Like the morning on the sea
Carry what I cannot hold
Turn the silver into gold

[Bridge]
And if the night comes early
And if the road runs long
I will hum it to the dark
Until the dark becomes a song

[Chorus]
Breathe on me, breathe on me
Like the morning on the sea
Carry what I cannot hold
Turn the silver into gold

[Outro]
Turn the silver into gold
`;

/** Steps a song has; a case that runs fewer is projected to this many. */
export const FULL_STEPS = 32;

export interface BenchCase {
	name: string;
	model: ModelId;
	seconds: number;
	steps: number;
	/** Runs of each engine, unless --runs says otherwise. */
	runs: number;
	request: SongRequest;
}

function benchCase(model: ModelId, seconds: number, steps: number, runs: number): BenchCase {
	// The song may not end before its time is up: every run has the same number of frames.
	const semantic_sampling = { ...MUSIC_SAMPLING, min_tokens: seconds * 25 };
	const long = { lyrics: SONG, semantic_sampling };
	return {
		name: `${seconds}s-${model}`,
		model,
		seconds,
		steps,
		runs,
		request: request({
			duration: seconds,
			steps,
			abc_sampling: ABC_SAMPLING,
			...(seconds > 10 ? long : {})
		})
	};
}

export const BENCH: BenchCase[] = [
	benchCase('3b', 10, FULL_STEPS, 3),
	benchCase('4.6b', 10, FULL_STEPS, 3),
	benchCase('3b', 60, FULL_STEPS, 2),
	benchCase('4.6b', 60, FULL_STEPS, 2),
	// All 32 steps of these take minutes, and every step is the same work.
	benchCase('3b', 180, 4, 1),
	benchCase('4.6b', 180, 4, 1)
];

export interface Sample {
	wall_ms: number;
	timings: Timings;
	/** What else the machine did meanwhile. */
	meanwhile: Disturbance;
}

export interface CaseResult {
	/** The machine was idle before, between and after the runs, and nobody disturbed one. */
	valid: boolean;
	problems: string[];
	checks: IdleCheck[];
	reference: Sample[];
	candidate: Sample[];
}

export interface Baseline {
	name: string;
	made: string;
	machine: string;
	reference: string;
	candidate?: { name: string; sha256?: string };
	fastMath: boolean;
	/** Measured with --allow-busy: `valid` of each case says whether that mattered. */
	allowBusy: boolean;
	limits: typeof LIMIT;
	/** By model: counts, which hold on any machine of the kind, busy or not. */
	work: Partial<Record<ModelId, { reference?: Work; candidate?: Work }>>;
	cases: Record<string, CaseResult>;
}

export function judge(
	checks: IdleCheck[],
	reference: Sample[],
	candidate: Sample[]
): Pick<CaseResult, 'valid' | 'problems'> {
	const problems = checks.flatMap((c, i) =>
		c.idle ? [] : [`check ${i + 1} of ${checks.length}: ${c.problems.join('; ')}`]
	);
	for (const [name, samples] of [
		['reference', reference],
		['candidate', candidate]
	] as const) {
		for (const [i, s] of samples.entries()) {
			const why = disturbed(s.meanwhile);
			if (why) problems.push(`${name}, run ${i + 1}: ${why}`);
		}
	}
	return { valid: problems.length === 0, problems };
}

/** Velocity evaluations of `steps` heun steps: two each, but one for the last. */
export const heunEvaluations = (steps: number) => 2 * steps - 1;

export const median = (xs: number[]) => {
	const s = [...xs].sort((a, b) => a - b);
	const mid = s.length >> 1;
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** One evaluation once everything is warm: from the steps between the first and the last. */
export function evaluationMs(t: Timings): number {
	const middle = t.sound.step_ms.slice(1, -1);
	return middle.length ? median(middle) / 2 : t.sound.ms / t.sound.evaluations;
}

export interface Metric {
	name: string;
	unit: 'ms' | 's';
	of(s: Sample): number | undefined;
	/** Estimated, not measured. */
	projected?: boolean;
}

const perToken = (stage: 'score' | 'music') => (s: Sample) => {
	const t = s.timings[stage];
	return t && (t.ms - t.prefill_ms) / t.tokens;
};

/** What the table shows. Times of a stage are in seconds, of a unit in milliseconds. */
export function metrics(c: BenchCase): Metric[] {
	const stages = ({ timings: t }: Sample) =>
		t.load.ms + (t.score?.ms ?? 0) + (t.music?.ms ?? 0) + t.sound.ms + t.decode.ms;
	const out: Metric[] = [
		{ name: 'load', unit: 's', of: (s) => s.timings.load.ms },
		{ name: 'score', unit: 's', of: (s) => s.timings.score?.ms },
		{ name: '  per token', unit: 'ms', of: perToken('score') },
		{ name: 'music', unit: 's', of: (s) => s.timings.music?.ms },
		{ name: '  prompt', unit: 'ms', of: (s) => s.timings.music?.prefill_ms },
		{ name: '  per token', unit: 'ms', of: perToken('music') },
		{ name: 'sound', unit: 's', of: (s) => s.timings.sound.ms },
		{ name: '  per evaluation', unit: 'ms', of: (s) => evaluationMs(s.timings) },
		{ name: 'decode', unit: 's', of: (s) => s.timings.decode.ms },
		{ name: 'the rest', unit: 's', of: (s) => s.wall_ms - stages(s) },
		{ name: 'total', unit: 's', of: (s) => s.wall_ms }
	];
	if (c.steps < FULL_STEPS) {
		const sound = ({ timings: t }: Sample) =>
			t.sound.ms + (heunEvaluations(FULL_STEPS) - t.sound.evaluations) * evaluationMs(t);
		out.push(
			{ name: `sound, ${FULL_STEPS} steps`, unit: 's', of: sound, projected: true },
			{
				name: `total, ${FULL_STEPS} steps`,
				unit: 's',
				of: (s) => s.wall_ms - s.timings.sound.ms + sound(s),
				projected: true
			}
		);
	}
	return out;
}
