import { describe, expect, it } from 'vitest';
import { Gpu } from './gpu';

/** A device whose submitted work ends when the test says so. */
function stand() {
	const done: (() => void)[] = [];
	const fail: ((e: Error) => void)[] = [];
	let submits = 0;
	const device = {
		createCommandEncoder: () => ({ finish: () => ({}) }),
		queue: {
			submit: () => void submits++,
			onSubmittedWorkDone: () =>
				new Promise<void>((resolve, reject) => {
					done.push(resolve);
					fail.push(reject);
				})
		}
	};
	const gpu = new Gpu();
	gpu.device = device as unknown as GPUDevice;
	gpu.paced = true;
	/** Queue a piece (an open encoder is work) and pace. */
	const piece = () => {
		(gpu as unknown as { encoder: unknown }).encoder = device.createCommandEncoder();
		let settled = false;
		const p = gpu.pace().then(() => (settled = true));
		return { p, settled: () => settled };
	};
	return { gpu, done, fail, piece, submits: () => submits };
}

const turn = () => new Promise((r) => setTimeout(r));

describe('Gpu.pace', () => {
	it('keeps one piece queued ahead and never a third', async () => {
		const s = stand();
		const a = s.piece();
		await turn();
		expect(a.settled()).toBe(true); // nothing before it to wait for
		const b = s.piece();
		await turn();
		expect(s.submits()).toBe(2); // handed over at once
		expect(b.settled()).toBe(false); // but a third has to wait until the first is done
		s.done[0]();
		await b.p;
		const c = s.piece();
		await turn();
		expect(c.settled()).toBe(false);
		s.done[1]();
		await c.p;
		expect(s.submits()).toBe(3);
	});

	it('forgets a failure of the work before discard(), but still waits for that work', async () => {
		const s = stand();
		await s.piece().p;
		const b = s.piece();
		s.fail[0](new Error('the first piece failed'));
		await expect(b.p).rejects.toThrow('the first piece failed');
		s.gpu.discard();
		// the next run's first piece: the second one of the failed run is still on the GPU
		const c = s.piece();
		await turn();
		expect(c.settled()).toBe(false);
		s.fail[1](new Error('and so did the second'));
		await c.p;
	});

	it('does nothing when unpaced or with nothing queued', async () => {
		const s = stand();
		await s.gpu.pace();
		expect(s.submits()).toBe(0);
		s.gpu.paced = false;
		await s.piece().p;
		expect(s.submits()).toBe(0);
	});
});
