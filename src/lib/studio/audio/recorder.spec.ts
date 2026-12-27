import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CancelledError } from '../../yue2/cancelled';
import type { AudioHost } from './context';
import { Player } from './player';
import { Recorder } from './recorder';
import { stubWorklets, TestContext } from './test-context';
import { project, source } from './test-project';

/** What the browser gives for a microphone; it asks the person for `asking` ms first. */
let asking = 0;
let streams: { id: string; live: boolean }[] = [];

beforeEach(async () => {
	vi.useFakeTimers();
	asking = 0;
	streams = [];
	await stubWorklets();
	const getUserMedia = async (c: { audio: { deviceId?: { exact: string } } }) => {
		await new Promise((done) => setTimeout(done, asking));
		const s = { id: c.audio.deviceId?.exact ?? '', live: true };
		streams.push(s);
		const track = {
			label: 'Microphone',
			getSettings: () => ({ deviceId: s.id }),
			addEventListener: () => {},
			stop: () => (s.live = false)
		};
		return { getTracks: () => [track], getAudioTracks: () => [track] };
	};
	vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

function rig() {
	const ctx = new TestContext();
	let users = 0;
	const host = {
		open: () => Promise.resolve(ctx.asContext),
		use: () => {
			users++;
			return () => void users--;
		},
		output: () =>
			Promise.resolve({ input: ctx.destination, delay: 0, onGain: null, close: () => {} })
	} as unknown as AudioHost;
	const player = new Player(source, { host });
	player.update(project([], []));
	const recorder = new Recorder(player, { host });
	const open = async () => {
		const opened = recorder.open();
		await ctx.run(0.1);
		await opened;
	};
	return { ctx, player, recorder, open, users: () => users };
}

describe('Recorder', () => {
	it('turns off a microphone that is allowed only after it was closed', async () => {
		asking = 200;
		const { ctx, recorder, users } = rig();
		const opened = recorder.open().catch((e: unknown) => e);
		await ctx.run(0.05);
		// the context must not fall asleep while the person thinks
		expect(users()).toBe(1);
		recorder.close();
		await ctx.run(0.5);
		expect(await opened).toBeInstanceOf(CancelledError);
		expect([recorder.state, streams.map((s) => s.live), users()]).toEqual(['closed', [false], 0]);
	});

	it('keeps the one asked for last, and nothing after closing', async () => {
		asking = 200;
		const { ctx, recorder, users } = rig();
		const first = recorder.open('a').catch((e: unknown) => e);
		await ctx.run(0.05);
		const second = recorder.open('b');
		await ctx.run(0.5);
		expect(await first).toBeInstanceOf(CancelledError);
		expect(await second).toEqual({ deviceId: 'b', label: 'Microphone' });
		expect(streams.map((s) => [s.id, s.live])).toEqual([
			['a', false],
			['b', true]
		]);
		expect([recorder.state, recorder.device?.deviceId]).toEqual(['armed', 'b']);
		recorder.close();
		expect([streams.some((s) => s.live), users()]).toEqual([false, 0]);
	});

	it('gives the same recording to everyone who stops it, and is ready for the next', async () => {
		const { ctx, recorder, open } = rig();
		await open();
		recorder.measured = 0.05;
		for (let i = 0; i < 2; i++) {
			await recorder.record({ from: 0 });
			await ctx.run(1);
			const stopped = [recorder.stop(), recorder.stop()];
			await ctx.run(0.05);
			stopped.push(recorder.stop());
			await ctx.run(0.2);
			const [a, b, c] = await Promise.all(stopped);
			expect(recorder.state).toBe('armed');
			expect([b === a, c === a]).toEqual([true, true]);
			expect(a!.channels[0].every((x) => x === 0.25)).toBe(true);
			expect(a!.gaps).toEqual([]);
			expect(a!.rounds[0].length).toBeGreaterThan(1.8);
		}
		expect(await recorder.stop()).toBeNull();
	});

	it('plays what it measures the delay with as loud as ever, whatever the clicks are set to', async () => {
		const loudest = async (level: number) => {
			const { ctx, player, recorder, open } = rig();
			player.setMetronome(false, level);
			await open();
			const measured = recorder.calibrate();
			await ctx.run(4);
			await measured;
			return ctx.output[0].reduce((m, x) => Math.max(m, Math.abs(x)), 0);
		};
		const full = await loudest(1);
		expect(full).toBeGreaterThan(0.1);
		expect(await loudest(0)).toBe(full);
	});

	it('lets its worklet go with the microphone', async () => {
		const { ctx, recorder, open } = rig();
		await open();
		const node = ctx.nodes.find((n) => 'ended' in n) as unknown as {
			ended: boolean;
			connect(to: unknown): void;
		};
		expect(node.ended).toBe(false);
		recorder.close();
		node.connect(ctx.destination); // to have it run
		await ctx.run(0.1);
		expect(node.ended).toBe(true);
	});
});
