// The server's handle on the GPU process, against a stand-in process (fixtures/stub-runner.ts):
// jobs that wait for a process to be ready, cancelled or stopped in every state, never take the
// server down (an unhandled rejection exits Bun) nor the job after them.

import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultRequest } from '../../src/lib/yue2/request';
import type { JobSpec } from '../src/request';
import { RunError, RunnerHost } from '../src/runner-host';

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
