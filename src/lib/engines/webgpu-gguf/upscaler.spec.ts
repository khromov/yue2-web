import { describe, expect, it } from 'vitest';
import { randomUpscaler } from './cpuref';
import { foldDoubling } from './upscaler';

describe('foldDoubling', () => {
	it('is "repeat every frame, then the 5-tap conv", ends included', () => {
		const N = 3;
		const C = 2;
		const T = 6;
		const rnd = randomUpscaler(5).random;
		const w = Float32Array.from({ length: N * 5 * C }, rnd);
		const x = Float32Array.from({ length: T * C }, rnd);
		const at = (t: number, c: number) => (t < 0 || t >= T ? 0 : x[t * C + c]);
		const folded = foldDoubling(w, N, C);
		for (let o = 0; o < 2 * T; o++)
			for (let n = 0; n < N; n++) {
				let direct = 0;
				let short = 0;
				for (let c = 0; c < C; c++) {
					for (let k = 0; k < 5; k++)
						direct += w[(n * 5 + k) * C + c] * at(Math.floor((o + k - 2) / 2), c);
					for (let k = 0; k < 3; k++)
						short += folded[o % 2][(n * 3 + k) * C + c] * at((o >> 1) + k - 1, c);
				}
				expect(short).toBeCloseTo(direct, 5);
			}
	});
});
