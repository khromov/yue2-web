// How far a job is, from what the engine, the splitter and the recipes report of it: a chain of
// steps, and in the one at work what it is doing just now. Nothing is made up: a step that can't
// say how far it is has no fraction. Only `overall` is an estimate, from how long the steps usually
// take beside each other.

import { FRAME_RATE } from '../../yue2/constants';
import type { PipelineEvent } from '../../yue2/pipeline';
import type { MakeStep } from '../make/run';
import type { SplitProgress } from '../separation/splitter';
import type { DownloadProgress } from './downloads';

/**
 * fetch: downloading all that the job needs and this browser hasn't got; write: the model writes the
 * music; paint: its sound is made; align: where its beats are; split: into stems (for a stem made
 * alone: how much of it is that instrument); listen: to a recording or a file; save: into the
 * browser's storage.
 */
export type StepId = 'fetch' | 'write' | 'paint' | 'align' | 'split' | 'listen' | 'save';
/**
 * What a step does now. wait: for its turn on the server; reconnect, busy: a download that is tried
 * again, as the connection is lost or the site that has the files answers with an error.
 */
export type Doing = 'wait' | 'download' | 'reconnect' | 'busy' | 'load' | 'work';

export interface Step {
	id: StepId;
	status: 'todo' | 'doing' | 'done' | 'failed';
	doing: Doing;
	/** Of what it is doing: bytes, seconds of music, or just parts of a whole. total 0: it can't say. */
	done: number;
	total: number;
	unit: 'bytes' | 'seconds' | 'parts';
	/** Seconds a download still takes, once that can be told. */
	left?: number | null;
}

export interface JobProgress {
	steps: readonly Step[];
	/** The take it works on, from 1. */
	take: number;
	takes: number;
	/** 0..1 of the whole job, an estimate; it never goes back. */
	overall: number;
	/** Jobs ahead on the server; null: it is not waiting there. */
	ahead: number | null;
}

/**
 * Shares of a take's time, roughly. No numbers suit both places: painting is two thirds of it in the
 * browser (3 min songs and single sections alike) and a good third on the Blood engine. These lie
 * between, so that the bar neither races nor stalls on either.
 */
const WEIGHT: Record<StepId, number> = {
	// it counts by itself: nobody can tell beforehand how long it takes beside the work
	fetch: 0,
	write: 0.3,
	paint: 0.45,
	align: 0.02,
	save: 0.01,
	split: 0.22,
	listen: 1
};

/** What the sound's steps are of painting it; the rest is its decoding. */
const PAINTED = 0.9;

const step = (id: StepId): Step => ({
	id,
	status: 'todo',
	doing: 'work',
	done: 0,
	total: 0,
	unit: 'parts'
});

export function startProgress(steps: readonly StepId[], takes = 1): JobProgress {
	return { steps: steps.map(step), take: 1, takes, overall: 0, ahead: null };
}

export type ProgressEvent =
	/** The next take, from 1, begins with step `at`. */
	| { type: 'take'; take: number; at: StepId }
	/** Of the download before the work. */
	| { type: 'fetch'; progress: DownloadProgress }
	| { type: 'step'; step: MakeStep | 'listen' }
	| { type: 'engine'; event: PipelineEvent }
	| { type: 'split'; progress: SplitProgress }
	| { type: 'queue'; ahead: number | null }
	/** 0..1 of a step that says so. */
	| { type: 'fraction'; fraction: number };

const STEP_OF: Record<MakeStep | 'listen', StepId> = {
	music: 'write',
	render: 'paint',
	fit: 'align',
	split: 'split',
	store: 'save',
	listen: 'listen'
};

const DOWNLOADING = { coming: 'download', lost: 'reconnect', busy: 'busy' } as const;

export function progressed(p: JobProgress, e: ProgressEvent): JobProgress {
	switch (e.type) {
		case 'take': {
			// what comes after this take's first step starts afresh; the steps before it are over
			const at = p.steps.findIndex((s) => s.id === e.at);
			const steps = p.steps.map((s, i): Step => {
				if (i < at) return { ...s, status: 'done' };
				return i === at ? { ...step(s.id), status: 'doing' } : step(s.id);
			});
			return withOverall({ ...p, take: e.take, steps });
		}
		case 'fetch': {
			const { done, total, state, left } = e.progress;
			// only a job that lacks something has this step, before all others
			const at = p.steps[0]?.id === 'fetch' ? p : { ...p, steps: [step('fetch'), ...p.steps] };
			return work(begin(at, 'fetch'), (s) => ({
				...doing(s, DOWNLOADING[state], done, total, 'bytes'),
				left
			}));
		}
		case 'step':
			return begin(p, STEP_OF[e.step]);
		case 'queue': {
			const next = { ...p, ahead: e.ahead };
			return e.ahead === null
				? work(next, (s) => (s.doing === 'wait' ? doing(s, 'work', 0, 0) : s))
				: work(next, (s) => doing(s, 'wait', 0, 0));
		}
		case 'split': {
			const { stage, done, total } = e.progress;
			return work(p, (s) => doing(s, stage === 'split' ? 'work' : stage, done, total));
		}
		case 'fraction':
			return work(p, (s) => doing(s, 'work', e.fraction, 1));
		case 'engine':
			return engineSaid(p, e.event);
	}
}

/** The step a job stopped at is the one that failed. */
export const failedProgress = (p: JobProgress): JobProgress => ({
	...p,
	ahead: null,
	steps: p.steps.map((s) => (s.status === 'doing' ? { ...s, status: 'failed' } : s))
});

export const finishedProgress = (p: JobProgress): JobProgress => ({
	...p,
	ahead: null,
	overall: 1,
	steps: p.steps.map((s) => ({ ...s, status: 'done' }))
});

/** 0..1 of what a step does now; null: it can't say. */
export const fractionOf = (s: Step): number | null =>
	s.total > 0 ? Math.min(1, s.done / s.total) : null;

export const currentStep = (p: JobProgress): Step | null =>
	p.steps.find((s) => s.status === 'doing' || s.status === 'failed') ?? null;

// ------------------------------------------------------------------------------------ within

const doing = (
	s: Step,
	what: Doing,
	done: number,
	total: number,
	unit: Step['unit'] = what === 'download' || what === 'load' ? 'bytes' : 'parts'
): Step => ({ ...s, doing: what, done, total, unit });

function begin(p: JobProgress, id: StepId): JobProgress {
	const at = p.steps.findIndex((s) => s.id === id);
	// a job without this step does it unseen (a sound written down on the way)
	if (at < 0 || p.steps[at].status === 'doing') return p;
	return withOverall({
		...p,
		steps: p.steps.map((s, i): Step => {
			if (i === at) return { ...step(id), status: 'doing' };
			return i < at ? { ...s, status: 'done' } : { ...step(s.id) };
		})
	});
}

function work(p: JobProgress, change: (s: Step) => Step): JobProgress {
	return withOverall({
		...p,
		steps: p.steps.map((s) => (s.status === 'doing' ? change(s) : s))
	});
}

function engineSaid(p: JobProgress, e: PipelineEvent): JobProgress {
	// a server that sends progress has begun
	const on = p.ahead === null ? p : { ...p, ahead: null };
	switch (e.type) {
		case 'load': {
			// the tokenizer is only ever loaded by downloading it, or is there at once
			const downloads = e.stage === 'tokenizer' || e.label.startsWith('Downloading');
			return work(on, (s) => doing(s, downloads ? 'download' : 'load', e.loaded, e.total));
		}
		case 'stage':
			return work(on, (s) => {
				if (e.stage.startsWith('load-') || e.stage === 'engine' || e.stage === 'tokenizer')
					return doing(s, 'load', 0, 0);
				return doing(s, 'work', 0, 0);
			});
		case 'progress':
			return work(on, (s) => {
				if (s.id === 'write')
					return doing(s, 'work', e.done / FRAME_RATE, e.total / FRAME_RATE, 'seconds');
				const part = e.total > 0 ? e.done / e.total : 0;
				// the sound's steps, then its decoding: one way on for whoever watches
				return doing(
					s,
					'work',
					e.stage === 'decode' ? PAINTED + (1 - PAINTED) * part : PAINTED * part,
					1
				);
			});
		default:
			return p;
	}
}

/**
 * The takes' songs are all made before the first is split (make/run.ts), so of a job for three takes
 * the splits are at the end.
 */
function withOverall(p: JobProgress): JobProgress {
	const weightOf = (steps: readonly Step[]) => steps.reduce((sum, s) => sum + WEIGHT[s.id], 0);
	const splitAt = p.steps.findIndex((s) => s.id === 'split');
	const inSplits = splitAt >= 0 && p.steps[splitAt].status !== 'todo';
	const first = splitAt < 0 ? p.steps : p.steps.slice(0, splitAt);
	const second = splitAt < 0 ? [] : p.steps.slice(splitAt);
	const [now, before] = inSplits
		? [second, weightOf(first) * p.takes + weightOf(second) * (p.take - 1)]
		: [first, weightOf(first) * (p.take - 1)];
	const own = now.reduce((sum, s) => {
		if (s.status === 'done') return sum + WEIGHT[s.id];
		// only its work counts: downloads and loads are not part of the estimate
		const part = s.status === 'doing' && s.doing === 'work' ? (fractionOf(s) ?? 0) : 0;
		return sum + WEIGHT[s.id] * part;
	}, 0);
	const overall = (before + own) / (weightOf(p.steps) * p.takes);
	return { ...p, overall: Math.max(p.overall, Math.min(1, overall)) };
}
