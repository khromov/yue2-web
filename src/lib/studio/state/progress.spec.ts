import { describe, expect, it } from 'vitest';
import type { PipelineEvent } from '../../yue2/pipeline';
import {
	currentStep,
	failedProgress,
	finishedProgress,
	fractionOf,
	progressed,
	startProgress,
	type JobProgress,
	type ProgressEvent
} from './progress';

const engine = (event: PipelineEvent): ProgressEvent => ({ type: 'engine', event });
const run = (p: JobProgress, events: ProgressEvent[]) => {
	const seen = [p];
	for (const e of events) seen.push(progressed(seen[seen.length - 1], e));
	return seen;
};
const last = (all: JobProgress[]) => all[all.length - 1];

const take = (n: number): ProgressEvent[] => [
	{ type: 'take', take: n, at: 'write' },
	{ type: 'step', step: 'music' },
	engine({ type: 'stage', stage: 'load-ar', label: 'Loading the music tower' }),
	engine({ type: 'load', stage: 'load-ar', label: 'Downloading a.gguf', loaded: 1e9, total: 4e9 }),
	engine({ type: 'load', stage: 'load-ar', label: 'Uploading', loaded: 1e9, total: 2e9 }),
	engine({ type: 'stage', stage: 'music', label: 'Writing' }),
	engine({ type: 'progress', stage: 'music', done: 500, total: 1000 }),
	{ type: 'step', step: 'render' },
	engine({ type: 'progress', stage: 'sound', done: 24, total: 48 }),
	engine({ type: 'progress', stage: 'decode', done: 10, total: 20 }),
	{ type: 'step', step: 'fit' },
	{ type: 'step', step: 'store' }
];
const split = (n: number): ProgressEvent[] => [
	{ type: 'take', take: n, at: 'split' },
	{ type: 'step', step: 'split' },
	{ type: 'split', progress: { stage: 'download', done: 1, total: 85 } },
	{ type: 'split', progress: { stage: 'split', done: 3, total: 4 } }
];
const steps = ['write', 'paint', 'align', 'split'] as const;

describe('the progress of a job', () => {
	it('says what each step does, in units somebody can read', () => {
		const seen = run(startProgress(steps), take(1)).map(currentStep);
		expect(seen[4]).toMatchObject({ id: 'write', doing: 'download', done: 1e9, unit: 'bytes' });
		expect(seen[5]).toMatchObject({ id: 'write', doing: 'load', unit: 'bytes' });
		expect(seen[6]).toMatchObject({ id: 'write', doing: 'work', total: 0 });
		expect(fractionOf(seen[6]!)).toBe(null);
		// 25 tokens are a second of music
		expect(seen[7]).toMatchObject({ doing: 'work', done: 20, total: 40, unit: 'seconds' });
		expect(fractionOf(seen[9]!)).toBeCloseTo(0.45);
		expect(fractionOf(seen[10]!)).toBeCloseTo(0.95);
		expect(seen[11]).toMatchObject({ id: 'align', status: 'doing' });
	});

	it('never goes back, over all takes and their splits', () => {
		const events = [take(1), take(2), take(3), split(1), split(2), split(3)].flat();
		const seen = run(startProgress(steps, 3), events);
		for (const [i, p] of seen.entries())
			if (i) expect(p.overall).toBeGreaterThanOrEqual(seen[i - 1].overall);
		const songs = seen[3 * take(1).length].overall;
		expect(songs).toBeGreaterThan(0.7);
		expect(songs).toBeLessThan(0.85);
		expect(last(seen).overall).toBeGreaterThan(0.95);
		expect(last(seen).overall).toBeLessThan(1);
		expect(finishedProgress(last(seen)).overall).toBe(1);
	});

	it.each([
		// measured on an M5 Pro, 4.6B Q6_K, six stems: shares of the job's time gone by
		['3 min in the browser', 0.21, 0.86],
		['a section again in the browser', 0.25, 0.85],
		['3 min with Blood', 0.35, 0.73],
		['1.5 min with Blood', 0.33, 0.67]
	])('stays near the clock: %s', (_, written, painted) => {
		const upTo = (...steps: ('music' | 'render' | 'fit')[]) =>
			last(
				run(startProgress(['write', 'paint', 'align', 'split', 'save']), [
					{ type: 'take', take: 1, at: 'write' },
					...steps.map((step): ProgressEvent => ({ type: 'step', step }))
				])
			).overall;
		expect(Math.abs(upTo('music', 'render') - written)).toBeLessThan(0.12);
		expect(Math.abs(upTo('music', 'render', 'fit') - painted)).toBeLessThan(0.12);
	});

	it('begins a take’s steps anew and leaves those before it done', () => {
		const p = last(
			run(startProgress(steps, 2), [...take(1), { type: 'take', take: 2, at: 'write' }])
		);
		expect([p.take, ...p.steps.map((s) => s.status)]).toEqual([2, 'doing', 'todo', 'todo', 'todo']);
		const q = progressed(p, { type: 'take', take: 1, at: 'split' });
		expect(q.steps.map((s) => s.status)).toEqual(['done', 'done', 'done', 'doing']);
	});

	it('waits in a server’s line, and works once it sends something', () => {
		const waits = last(
			run(startProgress(steps), [...take(1).slice(0, 2), { type: 'queue', ahead: 2 }])
		);
		expect([waits.ahead, currentStep(waits)!.doing]).toEqual([2, 'wait']);
		const on = progressed(waits, { type: 'queue', ahead: null });
		expect([on.ahead, currentStep(on)!.doing]).toEqual([null, 'work']);
		const sent = progressed(waits, engine({ type: 'progress', stage: 'music', done: 1, total: 2 }));
		expect([sent.ahead, currentStep(sent)!.doing]).toEqual([null, 'work']);
	});

	it('has the download before the work as a step of its own, which counts for itself', () => {
		const fetch = (done: number, more = {}): ProgressEvent => ({
			type: 'fetch',
			progress: { done, total: 5e9, state: 'coming', left: null, ...more }
		});
		const seen = run(startProgress(steps), [
			fetch(0),
			fetch(2e9, { left: 90 }),
			fetch(2e9, { state: 'lost' }),
			fetch(5e9),
			...take(1)
		]);
		expect(seen[1].steps.map((s) => s.status)).toEqual(['doing', 'todo', 'todo', 'todo', 'todo']);
		expect(currentStep(seen[2])).toMatchObject({ doing: 'download', done: 2e9, left: 90 });
		expect(currentStep(seen[3])).toMatchObject({ doing: 'reconnect', done: 2e9, unit: 'bytes' });
		expect(seen[4].overall).toBe(0);
		const busy = progressed(seen[1], fetch(2e9, { state: 'busy' }));
		expect(currentStep(busy)).toMatchObject({ doing: 'busy', done: 2e9, unit: 'bytes' });
		expect(currentStep(seen[5])).toMatchObject({ id: 'write', doing: 'work' });
		const without = last(run(startProgress(steps), take(1)));
		expect(last(seen).overall).toBe(without.overall);
		expect(last(seen).steps[0]).toMatchObject({ id: 'fetch', status: 'done' });
		expect(failedProgress(seen[3]).steps[0].status).toBe('failed');
	});

	it('keeps the step it failed at', () => {
		const p = failedProgress(last(run(startProgress(steps), take(1).slice(0, 8))));
		expect(p.steps.map((s) => s.status)).toEqual(['done', 'failed', 'todo', 'todo']);
	});
});
