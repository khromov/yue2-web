import { describe, expect, it } from 'vitest';
import { TakeSteps } from './take-steps.svelte';

const takes = ['a', 'b', 'c', 'd'].map((id) => ({ id })) as never;

/** A clip whose takes come into place only when they are let. */
function slow() {
	const clip = { id: 'clip', active: 'a' as string | null, takes };
	const asked: (string | null)[] = [];
	const waiting: (() => void)[] = [];
	const steps = new TakeSteps((_clip, takeId) => {
		asked.push(takeId);
		return new Promise<void>((done) =>
			waiting.push(() => {
				clip.active = takeId;
				done();
			})
		);
	});
	const arrive = async () => {
		waiting.shift()?.();
		await new Promise((r) => setTimeout(r));
	};
	return { clip, asked, steps, arrive };
}

describe('from take to take', () => {
	it('counts every press, also before the first take is in its place', async () => {
		const { clip, asked, steps, arrive } = slow();
		steps.step(clip, 1);
		steps.step(clip, 1);
		expect(steps.step(clip, 1)).toBe('d');
		expect(steps.of(clip)).toBe('d');
		await arrive();
		await arrive();
		// the one between is left out
		expect(asked).toEqual(['b', 'd']);
		expect(clip.active).toBe('d');
	});

	it('ends with the last one asked for, and then follows the project again', async () => {
		const { clip, steps, arrive } = slow();
		void steps.take('clip', 'c');
		void steps.take('clip', null);
		await arrive();
		await arrive();
		expect(clip.active).toBeNull();
		expect(steps.of({ id: 'clip', active: 'b' })).toBe('b');
	});

	it('does not get stuck when one can’t be chosen', async () => {
		const steps = new TakeSteps(() => Promise.reject(new Error('gone')));
		await expect(steps.take('clip', 'b')).rejects.toThrow('gone');
		expect(steps.of({ id: 'clip', active: 'a' })).toBe('a');
	});
});
