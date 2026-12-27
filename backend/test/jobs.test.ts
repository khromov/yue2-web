import { describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RemoteEvent, RemoteResult } from '../../src/lib/remote/protocol';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import { defaultRequest } from '../../src/lib/yue2/request';
import { config } from '../src/config';
import { RunError, type EngineHost } from '../src/engine-host';
import { Jobs, type Job } from '../src/jobs';
import type { JobSpec } from '../src/request';

/** Stands in for the GPU process: each run waits until the test settles it. */
class FakeRunner {
	runs = new Map<
		string,
		{
			onEvent: (e: PipelineEvent) => void;
			resolve: (r: RemoteResult) => void;
			reject: (e: Error) => void;
		}
	>();
	cancelled: string[] = [];
	run(id: string, _spec: JobSpec, _folder: string, onEvent: (e: PipelineEvent) => void) {
		return new Promise<RemoteResult>((resolve, reject) =>
			this.runs.set(id, { onEvent, resolve, reject })
		);
	}
	cancel(id: string) {
		this.cancelled.push(id);
		this.runs.get(id)?.reject(new RunError('Cancelled.', true));
	}
	kill(id: string, message: string) {
		this.runs.get(id)?.reject(new RunError(message, false));
	}
}

const spec: JobSpec = {
	kind: 'plan',
	selection: { engine: 'webgpu-gguf', model: 'ftw-4.6b', weights: 'Q6_K', decoder: 'rs-x3-v1' },
	request: defaultRequest()
};
const plan: RemoteResult = {
	kind: 'plan',
	plan: { score: 'X:1', abcIds: [1], lmSeed: 1, truncated: false, attempts: 1, timings: {} }
};
const tick = () => Bun.sleep(0);

function setup(over: Partial<typeof config> = {}) {
	const runner = new FakeRunner();
	const jobs = new Jobs(runner as unknown as EngineHost, { ...config, maxQueue: 2, ...over });
	return { runner, jobs };
}

function watch(job: Job, after = -1) {
	const seen: { seq: number | null; event: RemoteEvent }[] = [];
	const off = job.subscribe(after, (seq, event) => seen.push({ seq, event }));
	return { seen, off };
}

describe('Jobs', () => {
	test('runs one job at a time, in order, and tells the others their place', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		const b = jobs.add('ip-b', spec) as Job;
		const c = jobs.add('ip-c', spec) as Job;
		await tick();
		expect(a.status).toBe('running');
		expect([b.queue.ahead, c.queue.ahead]).toEqual([1, 2]);
		expect(jobs.stats).toEqual({ waiting: 2, running: true });
		const w = watch(c);
		runner.runs.get(a.id)!.resolve(plan);
		await tick();
		expect(a.status).toBe('done');
		expect(b.status).toBe('running');
		expect(c.queue).toEqual({ ahead: 1, waiting: 1 });
		expect(w.seen.map((s) => s.event)).toContainEqual({ type: 'queue', ahead: 1, waiting: 1 });
	});

	test('takes one unfinished job per client and a bounded queue', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		expect(jobs.add('ip-a', spec)).toBe('ip-busy');
		jobs.add('ip-b', spec);
		jobs.add('ip-c', spec);
		expect(jobs.add('ip-d', spec)).toBe('queue-full');
		await tick();
		runner.runs.get(a.id)!.resolve(plan);
		await tick();
		// a finished job frees its client
		expect(jobs.add('ip-a', spec)).not.toBe('ip-busy');
	});

	test('a client with no limit (this machine) may queue several, the queue still bounded', () => {
		const { jobs } = setup();
		expect(jobs.add(null, spec)).not.toBeString();
		expect(jobs.add(null, spec)).not.toBeString();
		expect(jobs.add(null, spec)).not.toBeString();
		// the first runs, two wait: the queue of 2 is full
		expect(jobs.add(null, spec)).toBe('queue-full');
		expect(jobs.stats).toEqual({ waiting: 2, running: true });
	});

	test('cancels a queued job at once and a running one through the GPU process', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		const b = jobs.add('ip-b', spec) as Job;
		await tick();
		const wb = watch(b);
		expect(jobs.cancel(b.id)).toBe(true);
		expect(b.status).toBe('cancelled');
		expect(wb.seen.at(-1)?.event).toEqual({ type: 'cancelled' });
		expect(jobs.cancel(b.id)).toBe(false);
		jobs.cancel(a.id);
		await tick();
		expect(runner.cancelled).toEqual([a.id]);
		expect(a.status).toBe('cancelled');
		expect(jobs.stats).toEqual({ waiting: 0, running: false });
	});

	test('keeps a place for a job whose sound is still arriving', () => {
		const { jobs } = setup();
		const leave = jobs.expect('ip-a') as () => void;
		expect(leave).toBeFunction();
		expect([jobs.expect('ip-a'), jobs.add('ip-a', spec)]).toEqual(['ip-busy', 'ip-busy']);
		expect(jobs.expect('ip-b')).toBeFunction();
		// a queue of two: both places are kept
		expect([jobs.expect(null), jobs.add('ip-c', spec)]).toEqual(['queue-full', 'queue-full']);
		leave();
		expect(jobs.add('ip-a', spec)).not.toBeString();
	});

	test('takes the sound of a waiting job along when that is cancelled', async () => {
		const resultsDir = await mkdtemp(join(tmpdir(), 'yue2-jobs-'));
		const { jobs } = setup({ resultsDir });
		jobs.add(null, spec);
		await mkdir(join(resultsDir, 'mine'));
		await Bun.write(join(resultsDir, 'mine', 'mix.f32'), 'x');
		jobs.add(null, { kind: 'split', splitter: 'bs-roformer-sw', audio: 'x' }, 'mine');
		expect(jobs.cancel('mine')).toBe(true);
		for (let i = 0; (await readdir(resultsDir)).length && i < 50; i++) await Bun.sleep(10);
		expect(await readdir(resultsDir)).toEqual([]);
		await rm(resultsDir, { recursive: true });
	});

	test('forgets a finished job when asked, never one under way', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		const b = jobs.add('ip-b', spec) as Job;
		await tick();
		expect([jobs.forget(a.id), jobs.forget(b.id), jobs.forget('nope')]).toEqual([
			false,
			false,
			false
		]);
		runner.runs.get(a.id)!.resolve(plan);
		await tick();
		expect(jobs.forget(a.id)).toBe(true);
		expect(jobs.find(a.id)).toBeUndefined();
		expect(b.status).toBe('running');
	});

	test('a failure ends the job with its message and the queue goes on', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		const b = jobs.add('ip-b', spec) as Job;
		await tick();
		runner.runs.get(a.id)!.reject(new RunError('The GPU process stopped unexpectedly.', false));
		await tick();
		expect(a.status).toBe('failed');
		expect(watch(a).seen.at(-1)?.event).toEqual({
			type: 'error',
			message: 'The GPU process stopped unexpectedly.'
		});
		expect(b.status).toBe('running');
	});

	test('keeps a short history: progress replaces progress, a late listener gets it all', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		await tick();
		const emit = runner.runs.get(a.id)!.onEvent;
		emit({ type: 'stage', stage: 'score', label: 'Writing the score' });
		for (let i = 1; i <= 500; i++) {
			emit({ type: 'progress', stage: 'score', done: i, total: 1000 });
			if (i % 50 === 0) emit({ type: 'score', text: `x${i}` });
		}
		emit({ type: 'log', message: 'hello' });
		emit({ type: 'progress', stage: 'score', done: 501, total: 1000 });
		const late = watch(a);
		const events = late.seen.map((s) => s.event);
		expect(events).toEqual([
			{ type: 'start' },
			{ type: 'pipeline', event: { type: 'stage', stage: 'score', label: 'Writing the score' } },
			{ type: 'pipeline', event: { type: 'progress', stage: 'score', done: 500, total: 1000 } },
			{ type: 'pipeline', event: { type: 'score', text: 'x500' } },
			{ type: 'pipeline', event: { type: 'log', message: 'hello' } },
			{ type: 'pipeline', event: { type: 'progress', stage: 'score', done: 501, total: 1000 } }
		]);
		// sequence numbers grow, and a listener can resume after one it saw
		const seqs = late.seen.map((s) => s.seq!);
		expect([...seqs].sort((x, y) => x - y)).toEqual(seqs);
		const resumed = watch(a, seqs[3]);
		expect(resumed.seen.map((s) => s.event.type)).toEqual(['pipeline', 'pipeline']);
	});

	test('sends progress to listeners at most every 250 ms, in order', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		await tick();
		const w = watch(a);
		const emit = runner.runs.get(a.id)!.onEvent;
		for (let i = 1; i <= 100; i++) emit({ type: 'progress', stage: 'music', done: i, total: 100 });
		expect(w.seen.filter((s) => s.event.type === 'pipeline')).toHaveLength(0);
		await Bun.sleep(300);
		const sent = w.seen.filter((s) => s.event.type === 'pipeline');
		expect(sent).toHaveLength(1);
		expect(sent[0]!.event).toEqual({
			type: 'pipeline',
			event: { type: 'progress', stage: 'music', done: 100, total: 100 }
		});
	});

	test('says in the log what the server held to its limits, and drops a request once over', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', { ...spec, notes: ['held to 60 s'] }) as Job;
		const b = jobs.add('ip-b', spec) as Job;
		await tick();
		expect(watch(a).seen.map((s) => s.event)).toContainEqual({
			type: 'pipeline',
			event: { type: 'log', message: 'held to 60 s' }
		});
		expect(a.spec).not.toBeNull();
		runner.runs.get(a.id)!.resolve(plan);
		jobs.cancel(b.id);
		await tick();
		// a finished or cancelled job keeps its outcome, not its (possibly large) request
		expect([a.spec, b.spec]).toEqual([null, null]);
	});

	test('forgets a cancelled job within a minute, a finished song after RESULT_TTL_S', async () => {
		const { runner, jobs } = setup({ resultTtlMs: 900_000 });
		const a = jobs.add('ip-a', spec) as Job;
		const b = jobs.add('ip-b', spec) as Job;
		await tick();
		jobs.cancel(b.id);
		runner.runs.get(a.id)!.resolve(plan);
		await tick();
		jobs.sweep(Date.now() + 61_000);
		expect(jobs.find(b.id)).toBeUndefined();
		expect(jobs.find(a.id)).toBe(a);
	});

	test('a listener that joins mid-update gets each progress report once', async () => {
		const { runner, jobs } = setup();
		const a = jobs.add('ip-a', spec) as Job;
		await tick();
		runner.runs.get(a.id)!.onEvent({ type: 'progress', stage: 'music', done: 1, total: 9 });
		// pending: in the history (replayed now) and due for the flush
		const w = watch(a);
		await Bun.sleep(300);
		const progress = w.seen.filter(
			(s) => s.event.type === 'pipeline' && s.event.event.type === 'progress'
		);
		expect(progress).toHaveLength(1);
	});

	test('cancels jobs nobody watches and forgets finished ones', async () => {
		const { runner, jobs } = setup({ abandonMs: 1000, resultTtlMs: 5000 });
		const a = jobs.add('ip-a', spec) as Job;
		const b = jobs.add('ip-b', spec) as Job;
		await tick();
		const w = watch(b);
		const t = Date.now();
		jobs.sweep(t + 2000);
		await tick();
		expect(runner.cancelled).toEqual([a.id]); // nobody listened to a
		expect(b.status).toBe('running'); // b has a listener
		w.off();
		expect(b.detachedAt).not.toBeNull();
		runner.runs.get(b.id)!.resolve(plan);
		await tick();
		jobs.sweep(Date.now() + 6000);
		expect(jobs.find(a.id)).toBeUndefined();
		expect(jobs.find(b.id)).toBeUndefined();
	});
});
