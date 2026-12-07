// Reference values from tools/onnx/common.py (rope_tables, timestep_features, frame_pos_embed),
// which the exported graphs were validated with.
import { describe, expect, it } from 'vitest';
import { framePosEmbed, narChunks, ropeRows, timestepFeatures, vaeWindows } from './math';

describe('onnx engine math', () => {
	it('RoPE rows match the float64 tables (theta 1e6, rotate-half)', () => {
		const { cos, sin } = ropeRows([0, 1, 1500, 24575]);
		const at = (r: number, i: number) => [cos[r * 64 + i], sin[r * 64 + i]];
		expect(at(0, 0)).toEqual([1, 0]);
		expect(at(1, 0)[0]).toBeCloseTo(0.5403022766113281, 6);
		expect(at(1, 0)[1]).toBeCloseTo(0.8414709568023682, 6);
		expect(at(1, 63)[1]).toBeCloseTo(1.2409377632138785e-6, 9);
		expect(at(2, 5)[0]).toBeCloseTo(0.701540470123291, 6);
		expect(at(2, 5)[1]).toBeCloseTo(0.7126296162605286, 6);
		expect(at(3, 0)[0]).toBeCloseTo(0.10831975936889648, 5);
		expect(at(3, 63)[1]).toBeCloseTo(0.030491318553686142, 6);
	});

	it('time features: cosine half first, float32 as torch', () => {
		const f = timestepFeatures(0.7310585786);
		const want: [number, number][] = [
			[0, 0.7444680333137512],
			[1, 0.7773823738098145],
			[63, 0.9999691247940063],
			[127, 1.0],
			[128, 0.6676580905914307],
			[129, 0.6290283799171448],
			[200, 0.004111032467335463],
			[255, 7.856010779505596e-5]
		];
		for (const [i, v] of want) expect(f[i]).toBeCloseTo(v, 6);
	});

	it('frame embedding: sin on even, cos on odd channels', () => {
		const pe = framePosEmbed(4502);
		const want: [number, number, number][] = [
			[0, 0, 0],
			[0, 1, 1],
			[1, 0, 0.8414710164070129],
			[1, 1, 0.5403022766113281],
			[17, 100, -0.988333523273468],
			[4501, 0, 0.7847375273704529],
			[4501, 1, -0.6198281645774841],
			[4501, 2047, 0.8986270427703857],
			[3000, 513, -0.02212712913751602]
		];
		for (const [p, c, v] of want) expect(pe[p * 2048 + c]).toBeCloseTo(v, 5);
	});

	it('decoder windows: exact, contiguous, one shape, never decoded twice', () => {
		// rs-x3-v1 (halo 60) and map-vae (halo 12), core 128, over many lengths
		for (const halo of [60, 12]) {
			for (let T = 1; T <= 1400; T++) {
				const ws = vaeWindows(T, 128, halo);
				const W = Math.min(T, 128 + 2 * halo);
				let next = 0;
				const seen = new Set<number>();
				for (const w of ws) {
					expect(w.n).toBe(W);
					expect(w.left).toBeGreaterThanOrEqual(0);
					expect(w.left + w.n).toBeLessThanOrEqual(T);
					expect(w.start).toBe(next); // contiguous cores
					expect(w.end).toBeGreaterThan(w.start);
					// every kept frame has `halo` frames of context or reaches a true end
					expect(w.left === 0 || w.start - w.left >= halo).toBe(true);
					expect(w.left + w.n === T || w.left + w.n - w.end >= halo).toBe(true);
					expect(seen.has(w.left)).toBe(false); // no window decoded twice
					seen.add(w.left);
					next = w.end;
				}
				expect(next).toBe(T);
			}
		}
		// the reported cases: T = 200 is one window; T = 300 (T % 128 = 44) two, not three
		expect(vaeWindows(200, 128, 60)).toEqual([{ left: 0, n: 200, start: 0, end: 200 }]);
		expect(vaeWindows(300, 128, 60).length).toBe(2);
	});

	it('NAR chunks: one size, cover every row, scores within the budget and the limit', () => {
		const GB = 2 ** 30;
		const cases: [number, number, number][] = [
			[202, 550, 4 * GB], // the validation case: one chunk
			[8002, 17_502, 4 * GB],
			[11_502, 24_502, 4 * GB], // the whole sound window over a 1,500-token prompt
			[11_502, 24_502, 128 * 2 ** 20] // WebGPU's default binding limit
		];
		for (const [N, keys, limit] of cases) {
			const { size, starts } = narChunks(N, keys, limit);
			const cap = Math.min(512 * 2 ** 20, limit / 2);
			expect(32 * size * keys).toBeLessThanOrEqual(cap);
			expect(starts[0]).toBe(0);
			expect(starts[starts.length - 1] + size).toBe(N);
			for (let i = 1; i < starts.length; i++) {
				expect(starts[i]).toBeGreaterThan(starts[i - 1]);
				expect(starts[i]).toBeLessThanOrEqual(starts[i - 1] + size); // no gap
			}
		}
		expect(narChunks(202, 550, 4 * GB)).toEqual({ size: 202, starts: [0] });
		expect(narChunks(11_502, 24_502, 4 * GB).size).toBe(677); // 17 chunks
		// forced small chunks (the browser case): 202 rows in chunks of at most 64 -> 4 of 51
		expect(narChunks(202, 550, 4 * GB, undefined, 64)).toEqual({
			size: 51,
			starts: [0, 51, 102, 151]
		});
	});
});
