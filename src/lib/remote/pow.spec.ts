import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { leadingZeroBits, solvePow } from './pow';
import { sha256 } from './sha256';

const node = (x: string | Uint8Array) => new Uint8Array(createHash('sha256').update(x).digest());

afterEach(() => void vi.unstubAllGlobals());

describe('solvePow', () => {
	/** What a page has that came over plain http from another machine. */
	const insecure = () =>
		vi.stubGlobal('crypto', { getRandomValues: () => new Uint8Array(), subtle: undefined });

	it('finds the same nonce in a page without crypto.subtle', async () => {
		const nonce = await solvePow('challenge', 13);
		expect(leadingZeroBits(node(`challenge:${nonce}`))).toBeGreaterThanOrEqual(13);
		insecure();
		expect(await solvePow('challenge', 13)).toBe(nonce);
	});

	it('gives the page its turn, and stops when asked, there too', async () => {
		insecure();
		const abort = new AbortController();
		// more bits than anything has: only the signal ends it
		const never = solvePow('challenge', 257, abort.signal);
		setTimeout(() => abort.abort(new Error('stopped')), 1);
		await expect(never).rejects.toThrow('stopped');
	});
});

describe('sha256', () => {
	it('is the real one, around every edge of its blocks', () => {
		for (let n = 0; n < 200; n++) {
			const x = Uint8Array.from({ length: n }, (_, i) => (i * 151 + n) & 0xff);
			expect([n, sha256(x)]).toEqual([n, node(x)]);
		}
	});
});
