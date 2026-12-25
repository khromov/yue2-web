// What the listening tools can be asked for, and doing it: the same in the worker, in the page and
// in tests.

import type { Fit } from '../model';
import type { KeyEstimate } from './detect-key';
import type { FitOptions, FitScore } from './fit';
import type { Hearing } from './notes';
import type { PitchFinder, PitchRange } from './pitch';
import type { Sound } from './resample';
import type { TempoEstimate } from './tempo';

export type AnalysisJob =
	| { type: 'fit'; sound: Sound; score: FitScore; options: FitOptions }
	| { type: 'apply'; sound: Sound; fit: Fit; from: number; frames: number | null }
	| { type: 'hear'; sound: Sound; range: PitchRange; shortest: number | null }
	| { type: 'tempo'; sound: Sound }
	| { type: 'key'; sound: Sound };

export interface AnalysisResults {
	fit: Fit;
	apply: Float32Array<ArrayBuffer>[];
	hear: Hearing;
	tempo: TempoEstimate;
	key: KeyEstimate;
}

export type ResultOf<J extends AnalysisJob> = AnalysisResults[J['type']];

/** Does one job. Each tool is loaded when first asked for, the pitch finder by `finder`. */
export async function runJob<J extends AnalysisJob>(
	job: J,
	finder: () => Promise<PitchFinder>,
	onProgress?: (fraction: number) => void
): Promise<ResultOf<J>>;
export async function runJob(
	job: AnalysisJob,
	finder: () => Promise<PitchFinder>,
	onProgress?: (fraction: number) => void
): Promise<AnalysisResults[AnalysisJob['type']]> {
	switch (job.type) {
		case 'fit':
			return (await import('./fit')).findFit(job.sound, job.score, job.options);
		case 'apply': {
			const { from, frames } = job;
			const { applyFit } = await import('./stretch');
			return applyFit(job.sound, job.fit, { from, frames: frames ?? undefined, onProgress });
		}
		case 'hear': {
			const { range, shortest } = job;
			const { hearNotes } = await import('./notes');
			return hearNotes(job.sound, await finder(), {
				range,
				shortest: shortest ?? undefined,
				onProgress
			});
		}
		case 'tempo':
			return (await import('./tempo')).findTempo(job.sound);
		case 'key':
			return (await import('./detect-key')).findKey(job.sound);
	}
}

/** The arrays of a result that can be handed over instead of copied. */
export function transfers(result: AnalysisResults[AnalysisJob['type']]): Transferable[] {
	if (Array.isArray(result)) return result.map((c) => c.buffer);
	if (!('track' in result)) return [];
	const { pitch, confidence, loudness } = result.track;
	return [pitch.buffer, confidence.buffer, loudness.buffer] as ArrayBuffer[];
}
