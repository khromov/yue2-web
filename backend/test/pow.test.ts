import { describe, expect, test } from 'bun:test';
import { leadingZeroBits, solvePow } from '../../src/lib/remote/pow';
import { Pow } from '../src/pow';

describe('leadingZeroBits', () => {
	test('counts whole and partial bytes', () => {
		expect(leadingZeroBits(Uint8Array.of(0x80))).toBe(0);
		expect(leadingZeroBits(Uint8Array.of(0x01))).toBe(7);
		expect(leadingZeroBits(Uint8Array.of(0, 0, 0x10))).toBe(19);
		expect(leadingZeroBits(Uint8Array.of(0, 0))).toBe(16);
	});
});

describe('Pow', () => {
	const pow = new Pow('secret', 12, 60_000);

	test('accepts a solution once', async () => {
		const { challenge, bits } = pow.issue();
		expect(bits).toBe(12);
		const nonce = await solvePow(challenge, bits);
		expect(pow.redeem(challenge, nonce)).toBeNull();
		expect(pow.redeem(challenge, nonce)).toMatch(/already used/);
	});

	test('refuses a wrong nonce', () => {
		const { challenge } = pow.issue();
		const zeros = (n: number) =>
			leadingZeroBits(new Bun.CryptoHasher('sha256').update(`${challenge}:${n}`).digest());
		let bad = 0;
		while (zeros(bad) >= 12) bad++;
		expect(pow.redeem(challenge, String(bad))).toMatch(/wrong/);
	});

	test('refuses a challenge it did not sign, or with fewer bits', async () => {
		const { challenge } = pow.issue();
		const [exp, , rnd, sig] = challenge.split('.');
		const easier = `${exp}.1.${rnd}.${sig}`;
		expect(pow.redeem(easier, await solvePow(easier, 1))).toMatch(/not issued/);
		const other = new Pow('other', 12, 60_000).issue().challenge;
		expect(pow.redeem(other, await solvePow(other, 12))).toMatch(/not issued/);
		const weak = new Pow('secret', 4, 60_000).issue().challenge;
		expect(pow.redeem(weak, await solvePow(weak, 4))).toMatch(/too easy/);
	});

	test('refuses an expired challenge and forgets spent ones once expired', async () => {
		const t = Date.now();
		const { challenge } = pow.issue(t - 120_000);
		expect(pow.redeem(challenge, await solvePow(challenge, 12))).toMatch(/expired/);
		const fresh = pow.issue(t);
		expect(pow.redeem(fresh.challenge, await solvePow(fresh.challenge, 12))).toBeNull();
		pow.sweep(t + 61_000);
		// swept: it would be "expired" now, not "already used"
		expect(pow.redeem(fresh.challenge, '0', t + 61_000)).toMatch(/expired/);
	});

	test('refuses garbage', () => {
		expect(pow.redeem(undefined, undefined)).toMatch(/No proof/);
		expect(pow.redeem('a.b', '1')).toMatch(/malformed/);
		expect(pow.redeem('x'.repeat(500), '1')).toMatch(/malformed/);
	});
});
