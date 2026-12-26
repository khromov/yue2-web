import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PipelineEvent } from '../yue2/pipeline';
import { defaultRequest } from '../yue2/request';
import type { WorkerRequest, WorkerResponse } from '../yue2/worker';
import { defaultSelection } from './settings';

/** A worker that writes down what it is sent and answers when told to. */
class TestWorker {
	static all: TestWorker[] = [];
	onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
	readonly sent: WorkerRequest[] = [];
	ended = false;
	constructor() {
		TestWorker.all.push(this);
	}
	postMessage(m: WorkerRequest) {
		this.sent.push(m);
	}
	terminate() {
		this.ended = true;
	}
	answer(type: WorkerRequest['type']) {
		const { id } = this.sent.findLast((m) => m.type === type)!;
		this.onmessage!({ data: { id, type: 'result', result: null } });
	}
	types = () => this.sent.map((m) => m.type);
}

let m: typeof import('./engine-client');
beforeEach(async () => {
	TestWorker.all = [];
	vi.stubGlobal('Worker', TestWorker);
	vi.resetModules();
	m = await import('./engine-client');
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise((done) => setTimeout(done));
const request = defaultRequest();
const generate = (onEvent?: (e: PipelineEvent) => void) =>
	m.quickEngine.generate(defaultSelection(), request, onEvent);

describe('the client', () => {
	it('is made when first asked for, is one for all, and is made anew after a crash', () => {
		expect(m.presentClient()).toBe(null);
		expect(TestWorker.all.length).toBe(0);
		const client = m.engineClient();
		expect([m.engineClient(), m.presentClient()]).toEqual([client, client]);
		expect(TestWorker.all[0].types()).toEqual(['configure']);
		client.terminate();
		expect(m.presentClient()).toBe(null);
		expect(m.engineClient()).not.toBe(client);
	});

	it('is told of another pace, and so are those to come', () => {
		m.configureEngine(true);
		expect(TestWorker.all.length).toBe(0);
		m.engineClient();
		m.configureEngine(false);
		m.engineClient().terminate();
		m.engineClient();
		const paces = TestWorker.all.flatMap((w) =>
			w.sent.flatMap((x) => (x.type === 'configure' ? [x.paced] : []))
		);
		expect(paces).toEqual([true, false, false]);
	});
});

describe('the GPU', () => {
	it('is one’s at a time, in the order asked', async () => {
		const first = await m.takeGpu('studio');
		const order: string[] = [];
		const quick = m.takeGpu('quick').then((done) => (order.push('quick'), done));
		const again = m.takeGpu('studio').then((done) => (order.push('studio'), done));
		await settle();
		expect([m.gpuHolder(), m.waitsForGpu('quick'), order]).toEqual(['studio', true, []]);
		first();
		first(); // twice is once
		(await quick)();
		(await again)();
		expect([order, m.gpuHolder(), m.waitsForGpu('quick')]).toEqual([
			['quick', 'studio'],
			null,
			false
		]);
	});

	it('is not waited for once the signal has fired', async () => {
		const done = await m.takeGpu('quick');
		const abort = new AbortController();
		const waiting = m.takeGpu('studio', abort.signal);
		abort.abort();
		await expect(waiting).rejects.toThrow('Cancelled.');
		expect(m.waitsForGpu('studio')).toBe(false);
		done();
		expect(m.gpuHolder()).toBe(null);
		await expect(m.takeGpu('studio', abort.signal)).rejects.toThrow('Cancelled.');
	});
});

describe('the quick song’s page', () => {
	it('has the GPU for as long as its run, and says that it waits for the studio', async () => {
		const done = await m.takeGpu('studio');
		const events: PipelineEvent[] = [];
		const run = generate((e) => events.push(e));
		await settle();
		expect(events).toEqual([{ type: 'stage', stage: 'engine', label: m.WAITING_FOR_STUDIO }]);
		expect(TestWorker.all.length).toBe(0);
		done();
		await settle();
		expect([m.gpuHolder(), TestWorker.all[0].types()]).toEqual([
			'quick',
			['configure', 'generate']
		]);
		TestWorker.all[0].answer('generate');
		await run;
		expect(m.gpuHolder()).toBe(null);
	});

	it('can be stopped while it waits, and while it runs', async () => {
		const done = await m.takeGpu('studio');
		const waiting = generate();
		m.quickEngine.cancel();
		await expect(waiting).rejects.toThrow('Cancelled.');
		done();
		const run = generate();
		await settle();
		m.quickEngine.cancel();
		expect(TestWorker.all[0].types()).toContain('cancel');
		TestWorker.all[0].answer('generate');
		await expect(run).rejects.toThrow('Cancelled.');
	});

	it('frees or ends nothing under the studio’s hands', async () => {
		m.engineClient();
		const [worker] = TestWorker.all;
		const done = await m.takeGpu('studio');
		await m.quickEngine.release();
		m.quickEngine.terminate();
		expect([worker.types(), worker.ended]).toEqual([['configure'], false]);
		done();
		m.quickEngine.release().catch(() => {});
		expect(worker.types()).toEqual(['configure', 'release']);
		m.quickEngine.terminate();
		expect(worker.ended).toBe(true);
	});
});
