import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AudioHost } from './context';
import { Preview } from './preview';
import { TestContext } from './test-context';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function rig(open?: () => Promise<AudioContext>) {
	const ctx = new TestContext();
	let users = 0;
	const later = async () => {
		await new Promise((done) => setTimeout(done, 30));
		return ctx.asContext;
	};
	const host = {
		open: open ?? later,
		use: () => {
			users++;
			return () => void users--;
		}
	} as unknown as AudioHost;
	const ends: string[] = [];
	const preview = new Preview({ host });
	const chord = (name: string, pitch: number) =>
		preview.chord([pitch], { beats: 1, onEnd: () => ends.push(name) });
	return { ctx, preview, ends, chord, users: () => users };
}

it('tells every chord once that it has ended, also one that was never heard', async () => {
	const { ctx, preview, ends, chord, users } = rig();
	void chord('a', 60);
	void chord('b', 62); // before a began
	expect(ends).toEqual(['a']);
	await ctx.run(0.2);
	expect(preview.beat).toBeGreaterThan(0);
	void chord('c', 64); // while b plays: it plays on until c is ready
	expect(ends).toEqual(['a']);
	await ctx.run(0.2);
	expect(ends).toEqual(['a', 'b']);
	await ctx.run(3); // c dies away
	expect(ends).toEqual(['a', 'b', 'c']);
	void chord('d', 65);
	preview.stop(); // before d began
	expect(ends).toEqual(['a', 'b', 'c', 'd']);
	await ctx.run(3);
	expect(ends).toHaveLength(4);
	expect([preview.beat, users()]).toEqual([null, 0]);
});

it('ends what the browser does not let start, and holds nothing awake for it', async () => {
	const { ends, chord, users } = rig(() => Promise.reject(new Error('Not allowed.')));
	await expect(chord('a', 60)).rejects.toThrow('Not allowed.');
	expect([ends, users()]).toEqual([['a'], 0]);
});
