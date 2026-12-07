import { describe, expect, it } from 'vitest';
import { narChunks } from './model';

/** The former chunking: 1024 rows, then the rest. */
function old(N: number): [number, number][] {
	const out: [number, number][] = [];
	for (let c0 = 0; c0 < N; c0 += 1024) out.push([c0, Math.min(N, c0 + 1024)]);
	return out;
}

/** Rows that went through the matrix-vector kernel (chunks of at most 8 rows). */
const gemvRows = (ch: [number, number][]) =>
	ch
		.filter(([a, b]) => b - a <= 8)
		.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i));

describe('narChunks', () => {
	it('covers the rows in order, in chunks of at most 2048 of near-equal size', () => {
		for (let N = 3; N <= 24578; N += N < 3200 ? 1 : 97) {
			const ch = narChunks(N);
			let next = 0;
			for (const [a, b] of ch) {
				expect(a).toBe(next);
				expect(b - a).toBeGreaterThan(0);
				expect(b - a).toBeLessThanOrEqual(2048);
				next = b;
			}
			expect(next).toBe(N);
			const body = ch.filter(([a, b]) => b - a > 8 || ch.length === 1).map(([a, b]) => b - a);
			if (body.length) expect(Math.max(...body) - Math.min(...body)).toBeLessThanOrEqual(1);
		}
	});

	it('keeps the matrix-vector rows of the 1024-row chunking, and adds none', () => {
		for (let N = 3; N <= 24578; N++) expect(gemvRows(narChunks(N))).toEqual(gemvRows(old(N)));
	});

	it('is the former chunking up to 1024 rows and with a tail of up to 8 rows', () => {
		for (const N of [3, 8, 52, 1024, 1025, 1032, 2049, 2056, 3074])
			if (N <= 1024 || N % 1024 <= 8) {
				const o = old(N);
				const c = narChunks(N);
				expect(c[c.length - 1]).toEqual(o[o.length - 1]);
			}
		expect(narChunks(1102)).toEqual([[0, 1102]]);
		expect(narChunks(2502)).toEqual([
			[0, 1251],
			[1251, 2502]
		]);
	});
});
