import { describe, expect, it } from 'vitest';
import { NOT_TIMED, fastProfile } from './fastprofile';

describe('fastProfile', () => {
	it('gives a measured GPU only the fast kernels that won there', () => {
		const mali = fastProfile('arm', 'valhall');
		expect(mali.flash).toBe(true);
		expect(mali.gemm).toBe(false);
		// one and two streams were slower, three and four faster
		expect(mali.gemvFrom).toBe(3);
		// its small paced pieces keep the large tile
		expect(mali.smallGrid).toBe(0);
		// of the sound tower's f16 kernels attention was faster, the GEMM slower
		expect([mali.gemmHalf, mali.flash2]).toEqual([false, true]);
		expect(fastProfile('ARM', 'Valhall')).toBe(mali);
	});

	it('gives a Mac every fast kernel but the GEMV for one and two streams', () => {
		const mac = fastProfile('apple', 'metal-3');
		expect(fastProfile('apple', 'metal-4')).toBe(mac);
		expect([mac.flash, mac.decode, mac.gemm, mac.guess]).toEqual([true, true, true, true]);
		expect([mac.gemmHalf, mac.flash2]).toEqual([true, true]);
		expect(mac.gemvFrom).toBe(3);
	});

	it('gives a GPU nobody has timed the exact kernels, and no guessed tokens', () => {
		for (const [vendor, architecture] of [
			['nvidia', 'lovelace'],
			['amd', 'rdna-3'],
			['intel', 'xe-lpg'],
			['qualcomm', 'adreno-7xx'],
			['arm', 'bifrost'],
			['apple', ''],
			['arm', ''],
			['', '']
		])
			expect(fastProfile(vendor, architecture)).toBe(NOT_TIMED);
		const { flash, flash2, decode, gemm, gemmHalf, guess, gemvFrom } = NOT_TIMED;
		expect([flash, decode, gemm, guess]).toEqual([false, false, false, false]);
		expect([flash2, gemmHalf]).toEqual([false, false]);
		expect(gemvFrom).toBe(Infinity);
	});
});
