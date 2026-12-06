import { describe, expect, it } from 'vitest';
import reference from './fixtures/reference.json';
import { curandUniform, philox4x32_10, splitSeed } from './philox';
import { MT19937, torchRandn } from './rng';

describe('philox4x32_10', () => {
	// Random123 known-answer tests (kat_vectors, philox4x32_10)
	it('matches the zero vector', () => {
		expect([...philox4x32_10(0, 0, 0, 0, 0, 0)]).toEqual([
			0x6627e8d5, 0xe169c58d, 0xbc57ac4c, 0x9b00dbd8
		]);
	});
	it('matches the all-ones vector', () => {
		const f = 0xffffffff;
		expect([...philox4x32_10(f, f, f, f, f, f)]).toEqual([
			0x408f276d, 0x41c83b0e, 0xa20bc7c6, 0x6d5451fd
		]);
	});
	it('matches the pi vector', () => {
		expect([
			...philox4x32_10(0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344, 0xa4093822, 0x299f31d0)
		]).toEqual([0xd16cfe09, 0x94fdcceb, 0x5001e420, 0x24126ea1]);
	});
	it('converts words to (0, 1]', () => {
		expect(curandUniform(0)).toBeGreaterThan(0);
		expect(curandUniform(0xffffffff)).toBeLessThanOrEqual(1);
	});
	it('splits 64-bit seeds', () => {
		expect(splitSeed(2 ** 33 + 5)).toEqual([5, 2]);
		expect(splitSeed(7)).toEqual([7, 0]);
	});
});

describe('torch CPU randn', () => {
	it('mt19937 matches the standard', () => {
		const mt = new MT19937(5489);
		expect(mt.nextU32()).toBe(3499211612);
	});
	for (const { seed, n, values } of reference.randn) {
		it(`matches torch.randn(${n}) at seed ${seed}`, () => {
			const got = torchRandn(seed, n);
			let maxErr = 0;
			for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(got[i] - values[i]));
			expect(maxErr).toBeLessThan(2e-6);
		});
	}
});
