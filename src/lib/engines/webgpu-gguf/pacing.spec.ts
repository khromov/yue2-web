import { describe, expect, it } from 'vitest';
import { narChunks, pacedChunks } from './model';
import { pacedByDefault } from './pacing';

/** Rows that go through the matrix-vector kernel (chunks of at most 8 rows). */
const gemvRows = (ch: [number, number][]) =>
	ch
		.filter(([a, b]) => b - a <= 8)
		.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i));

describe('pacedChunks', () => {
	it('covers the rows in order, each chunk from a multiple of 512, none shorter unless N is', () => {
		for (let N = 1; N <= 24578; N += N < 2200 ? 1 : 97) {
			const ch = pacedChunks(N);
			let next = 0;
			for (const [a, b] of ch) {
				expect(a).toBe(next);
				expect(a % 512).toBe(0);
				expect(b - a).toBeGreaterThanOrEqual(Math.min(N, 512));
				expect(b - a).toBeLessThan(1024);
				next = b;
			}
			expect(next).toBe(N);
			// the matrix-vector kernel only where one dispatch of N rows takes it too
			expect(gemvRows(ch)).toEqual(N <= 8 ? gemvRows([[0, N]]) : []);
		}
	});
});

describe('narChunks, paced', () => {
	it('splits the same body smaller, keeps the same tail: the same rows take the same kernel', () => {
		for (let N = 3; N <= 24578; N += N < 3200 ? 1 : 97) {
			const paced = narChunks(N, true);
			const plain = narChunks(N);
			let next = 0;
			for (const [a, b] of paced) {
				expect(a).toBe(next);
				expect(b - a).toBeLessThan(1024);
				next = b;
			}
			expect(next).toBe(N);
			expect(gemvRows(paced)).toEqual(gemvRows(plain));
		}
	});
});

describe('pacedByDefault', () => {
	const desktop =
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
	const pixel =
		'Mozilla/5.0 (Linux; Android 16; Pixel 10 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36';
	const iphone =
		'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
	const tablet =
		'Mozilla/5.0 (Linux; Android 16; SM-X920) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

	it('paces phones and tablets', () => {
		expect(pacedByDefault('imagination', pixel)).toBe(true);
		expect(pacedByDefault('qualcomm', tablet)).toBe(true);
		expect(pacedByDefault('apple', iphone)).toBe(true);
		expect(pacedByDefault('', desktop, true)).toBe(true);
	});

	it('paces a mobile-class GPU whatever the browser says (an Arm Chromebook)', () => {
		expect(pacedByDefault('arm', desktop)).toBe(true);
		expect(pacedByDefault('Imagination', desktop)).toBe(true);
	});

	it('leaves desktops and laptops unpaced', () => {
		for (const vendor of ['apple', 'nvidia', 'amd', 'intel', 'qualcomm', ''])
			expect(pacedByDefault(vendor, desktop, false)).toBe(false);
	});
});
