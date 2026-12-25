import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioHost } from './context';
import { stubWorklets, TestContext } from './test-context';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Goes to sleep and wakes up as browsers do: it says so only once it has. */
class Sleeper {
	state: AudioContextState = 'suspended';
	private async become(state: AudioContextState) {
		await new Promise((done) => setTimeout(done, 20));
		this.state = state;
	}
	resume = () => this.become('running');
	suspend = () => this.become('suspended');
}

it('sleeps when nothing has used it for a while, and wakes up even on its way there', async () => {
	vi.stubGlobal('AudioContext', Sleeper);
	const host = new AudioHost();
	const open = async () => {
		const opened = host.open();
		await vi.advanceTimersByTimeAsync(100);
		return (await opened).state;
	};
	const release = host.use();
	expect(await open()).toBe('running');
	release();
	await vi.advanceTimersByTimeAsync(20_010); // told to sleep, not asleep yet
	const again = host.use();
	expect(await open()).toBe('running');
	again();
	await vi.advanceTimersByTimeAsync(19_000);
	const ctx = await host.open();
	expect(ctx.state).toBe('running');
	await vi.advanceTimersByTimeAsync(1100);
	expect(ctx.state).toBe('suspended');
	expect(await open()).toBe('running');
});

it('ends its limiter with the way out', async () => {
	await stubWorklets();
	const ctx = new TestContext();
	const out = await new AudioHost().output(ctx.asContext);
	const node = out.input as unknown as { ended: boolean };
	await ctx.run(0.1);
	expect([out.delay > 0, node.ended]).toEqual([true, false]);
	out.close();
	(node as unknown as { connect(to: unknown): void }).connect(ctx.destination); // to have it run
	await ctx.run(0.1);
	expect(node.ended).toBe(true);
});
