import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onFrame } from './frames';

let queued: Map<number, (ms: number) => void>;

beforeEach(() => {
	queued = new Map();
	let id = 0;
	vi.stubGlobal('requestAnimationFrame', (f: (ms: number) => void) => {
		queued.set(++id, f);
		return id;
	});
	vi.stubGlobal('cancelAnimationFrame', (i: number) => queued.delete(i));
});
afterEach(() => vi.unstubAllGlobals());

function draw(ms: number) {
	const now = [...queued.values()];
	queued.clear();
	for (const f of now) f(ms);
}

describe('the animation loop', () => {
	it('is one for all, and stops with the last listener', () => {
		const [a, b] = [vi.fn(), vi.fn()];
		const stopA = onFrame(a);
		const stopB = onFrame(b);
		expect(queued.size).toBe(1);
		draw(1500);
		expect([a.mock.calls, b.mock.calls]).toEqual([[[1.5]], [[1.5]]]);
		stopA();
		draw(1516);
		expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 2]);
		stopB();
		expect(queued.size).toBe(0);
		// and starts again
		const stop = onFrame(a);
		draw(2000);
		expect(a).toHaveBeenLastCalledWith(2);
		stop();
	});

	it('goes on when a listener leaves during a frame', () => {
		const after = vi.fn();
		const stop = onFrame(() => stop());
		const stopAfter = onFrame(after);
		draw(1);
		draw(2);
		expect(after).toHaveBeenCalledTimes(2);
		stopAfter();
	});
});
