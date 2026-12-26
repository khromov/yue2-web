// The server's handle on the GPU process, against a stand-in process (fixtures/stub-runner.ts):
// jobs that wait for a process to be ready, cancelled or stopped in every state, never take the
// server down (an unhandled rejection exits Bun) nor the job after them.

import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultRequest } from '../../src/lib/yue2/request';
import { unpackWindow } from '../../src/lib/remote/codec';
import type { RemoteWindow } from '../../src/lib/remote/protocol';
import { RunError } from '../src/engine-host';
import type { JobSpec } from '../src/request';
import { RunnerHost } from '../src/runner-host';

const STUB = join(import.meta.dir, 'fixtures/stub-runner.ts');
const spec: JobSpec = {
	kind: 'plan',
	selection: { engine: 'webgpu-gguf', model: 'ftw-4.6b', weights: 'Q6_K', decoder: 'rs-x3-v1' },
	request: defaultRequest()
};
const noop = () => {};

let host: RunnerHost | null = null;
function start(env: Record<string, string>) {
	host = new RunnerHost(STUB, { ...process.env, ...env });
	host.start();
	return host;
}
afterEach(() => {
	host?.stop();
	host = null;
});

describe('RunnerHost', () => {
	test('a job waits for the process to be ready, then runs', async () => {
		const h = start({ STUB_READY_MS: '200' });
		const result = await h.run('a', spec, '', noop);
		expect(result.kind).toBe('plan');
	});

	test('latents reach the process as they are (the IPC is JSON)', async () => {
		const known = Float32Array.from({ length: 6 * 64 }, (_, i) => Math.fround(i / 7));
		const h = start({ STUB_READY_MS: '0' });
		const render: JobSpec = {
			kind: 'render',
			selection: spec.selection,
			request: spec.request,
			tokens: Array.from({ length: 20 }, () => 1),
			window: { from: 4, to: 6, margin: 2, known },
			notes: []
		};
		const e = await h.run('a', render, '/results/a', noop).catch((err: unknown) => err as Error);
		const got = JSON.parse((e as Error).message) as { folder: string; window: RemoteWindow };
		expect(got.folder).toBe('/results/a');
		const back = unpackWindow(got.window, 20)!;
		expect(back).toMatchObject({ from: 4, to: 6, margin: 2 });
		// the margins to the bit; what is inside doesn't travel
		expect(back.known!.subarray(0, 128)).toEqual(known.subarray(0, 128));
		expect(back.known!.subarray(256)).toEqual(known.subarray(256));
	});

	test('a job cancelled before the process is ready ends at once, and nothing crashes', async () => {
		const h = start({ STUB_READY_MS: '-1' });
		const p = h.run('a', spec, '', noop);
		await Bun.sleep(50);
		h.cancel('a');
		const e = await p.catch((err: unknown) => err);
		expect(e).toBeInstanceOf(RunError);
		expect((e as RunError).aborted).toBe(true);
		// the host takes the next job (it waits for the process, as the first did)
		const next = h.run('b', spec, '', noop);
		h.kill('b', 'too long');
		expect(next).rejects.toThrow('too long');
		await next.catch(() => {});
	});

	test('gives the memory back after the job that has it, and says when', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'yue2-stub-'));
		try {
			const h = start({ STUB_READY_MS: '0', STUB_HANG_ONCE: join(dir, 'hung') });
			// a process that is only starting has none
			await h.release();
			const job = h.run('a', spec, '', noop).catch((e: unknown) => e);
			while (!(await Bun.file(join(dir, 'hung')).exists())) await Bun.sleep(5);
			let free = false;
			const freed = h.release().then(() => (free = true));
			await Bun.sleep(50);
			expect(free).toBe(false);
			h.cancel('a');
			expect(await job).toMatchObject({ aborted: true });
			await freed;
			// with nothing running: at once
			await h.release();
			expect((await h.run('b', spec, '', noop)).kind).toBe('plan');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	test('the real process answers a release, and makes the next job', async () => {
		host = new RunnerHost(join(import.meta.dir, '../src/runner.ts'), {
			...process.env,
			ALLOW_MOCK: '1',
			PREFETCH: '0',
			MODELS_DIR: join(import.meta.dir, '../models')
		});
		host.start();
		const mock: JobSpec = {
			...spec,
			selection: { engine: 'mock', model: 'ftw-4.6b', weights: 'mock', decoder: 'map-vae' }
		};
		expect((await host.run('a', mock, '', noop)).kind).toBe('plan');
		await host.release();
		expect((await host.run('b', mock, '', noop)).kind).toBe('plan');
	}, 60_000);

	test('after a job is stopped for its time, the next waits for the new process', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'yue2-stub-'));
		try {
			const h = start({ STUB_READY_MS: '0', STUB_HANG_ONCE: join(dir, 'hung') });
			const first = h.run('a', spec, '', noop);
			await Bun.sleep(200); // sent, and hanging
			h.kill('a', 'The song took longer than this server allows.');
			expect(first).rejects.toThrow('took longer');
			await first.catch(() => {});
			// not sent to the process being stopped: it runs on its successor
			const second = await h.run('b', spec, '', noop);
			expect(second.kind).toBe('plan');
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}, 15_000);
});
