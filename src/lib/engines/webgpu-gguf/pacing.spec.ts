import { describe, expect, it } from 'vitest';
import { narChunks, pacedAttentionRows, pacedChunks } from './model';
import { pacedByDefault } from './pacing';

/** Rows that go through the matrix-vector kernel (chunks of at most 8 rows). */
const gemvRows = (ch: [number, number][]) =>
	ch
		.filter(([a, b]) => b - a <= 8)
		.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i));

describe('pacedChunks', () => {
	it('covers the rows in order from multiples of max, none on the matrix-vector kernel unless N is', () => {
		for (const max of [64, 128, 512])
			for (let N = 1; N <= 24578; N += N < 2200 ? 1 : 97) {
				const ch = pacedChunks(N, max);
				let next = 0;
				for (const [a, b] of ch) {
					expect(a).toBe(next);
					expect(a % max).toBe(0);
					expect(b - a).toBeLessThanOrEqual(max + 8);
					next = b;
				}
				expect(next).toBe(N);
				expect(gemvRows(ch)).toEqual(N <= 8 ? gemvRows([[0, N]]) : []);
			}
	});
});

describe('narChunks, paced', () => {
	it('splits the same body smaller, keeps the same tail: the same rows take the same kernel', () => {
		for (let N = 3; N <= 24578; N += N < 3200 ? 1 : 97) {
			const paced = narChunks(N, true);
			let next = 0;
			for (const [a, b] of paced) {
				expect(a).toBe(next);
				expect(b - a).toBeLessThanOrEqual(520);
				next = b;
			}
			expect(next).toBe(N);
			expect(gemvRows(paced)).toEqual(gemvRows(narChunks(N)));
		}
	});
});

describe('pacedAttentionRows', () => {
	it('a multiple of 64 from 64 to 512, fewer over more keys', () => {
		let last = Infinity;
		for (let keys = 1; keys <= 24576 * 2; keys += 97) {
			const r = pacedAttentionRows(keys);
			expect(r % 64).toBe(0);
			expect(r).toBeGreaterThanOrEqual(64);
			expect(r).toBeLessThanOrEqual(512);
			expect(r).toBeLessThanOrEqual(last);
			if (r > 64) expect(r * keys).toBeLessThanOrEqual(512 * 2048);
			last = r;
		}
	});
});

describe('pacedByDefault', () => {
	const macChrome =
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
	const macSafari =
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15';
	const macFirefox =
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 15.7; rv:146.0) Gecko/20100101 Firefox/146.0';
	const windows =
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
	const pixel =
		'Mozilla/5.0 (Linux; Android 16; Pixel 10 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36';
	const iphone =
		'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
	const androidTablet =
		'Mozilla/5.0 (Linux; Android 16; SM-X920) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';
	/** Chrome on Android with "desktop site" (the default on large tablets). */
	const desktopSite =
		'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

	it('never paces a Mac', () => {
		for (const ua of [macChrome, macSafari, macFirefox]) {
			expect(pacedByDefault('apple', ua)).toBe(false);
			expect(pacedByDefault('apple', ua, false)).toBe(false);
		}
	});

	it('paces phones and tablets, an iPad (a Mac user agent, the page says it is one) too', () => {
		expect(pacedByDefault('img-tec', pixel)).toBe(true);
		expect(pacedByDefault('qualcomm', androidTablet)).toBe(true);
		expect(pacedByDefault('apple', iphone)).toBe(true);
		expect(pacedByDefault('apple', macSafari, true)).toBe(true);
	});

	it('paces a phone or tablet in "desktop site" mode by its GPU', () => {
		for (const vendor of ['img-tec', 'arm', 'qualcomm', 'samsung'])
			expect(pacedByDefault(vendor, desktopSite, false)).toBe(true);
	});

	it('leaves desktops and laptops unpaced, Windows on Snapdragon too', () => {
		for (const vendor of ['nvidia', 'amd', 'intel', 'qualcomm', ''])
			expect(pacedByDefault(vendor, windows, false)).toBe(false);
		for (const vendor of ['nvidia', 'amd', 'intel'])
			expect(pacedByDefault(vendor, desktopSite, false)).toBe(false);
	});
});
