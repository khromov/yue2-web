// Token draws must match yue2.cpp's sampler (tools/fixtures/sampler-harness.cpp) id for id.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHASES, type Phase } from './constants';
import { distribution, draw, type SamplingParams } from './sampling';

const s = (
	temperature: number,
	topP: number,
	topK: number,
	repetitionPenalty: number,
	penaltyWindow: number,
	minTokens: number,
	maxTokens: number
): SamplingParams => ({
	temperature,
	topP,
	topK,
	repetitionPenalty,
	penaltyWindow,
	minTokens,
	maxTokens
});

const CASES: { phase: Phase; s: SamplingParams; seed: number; steps: number }[] = [
	{ phase: 'semantic', s: s(0.92, 0.95, 100, 1.3, 100, 5, 12000), seed: 4646, steps: 60 },
	{ phase: 'abc', s: s(0.98, 0.95, 50, 1.005, 100, 3, 6144), seed: 287075098, steps: 40 },
	{ phase: 'semantic', s: s(1.0, 0.95, 100, 1.2, 50, 0, 9000), seed: 5000000000, steps: 40 },
	{ phase: 'abc', s: s(0.7, 0.9, 30, 1.005, 100, 0, 4096), seed: 7, steps: 40 }
];

const expected = readFileSync(join(import.meta.dirname, 'fixtures/sampler-cpp.txt'), 'utf8')
	.trim()
	.split('\n')
	.map((l) => l.split(':')[1].trim().split(' ').map(Number));

describe('sampler parity with yue2.cpp', () => {
	CASES.forEach((k, c) => {
		it(`case ${c} (${k.phase}, seed ${k.seed})`, () => {
			const { rows, end } = PHASES[k.phase];
			let st = (12345 + c) >>> 0;
			const lcg = () => (st = (Math.imul(st, 1664525) + 1013904223) >>> 0);
			const logits = new Float32Array(rows);
			const history: number[] = [];
			const got: number[] = [];
			for (let step = 0; step < k.steps; step++) {
				for (let i = 0; i < rows; i++) {
					logits[i] = Math.fround(Math.fround(Math.fround((lcg() >>> 8) / 16777216) * 6) - 3);
				}
				for (let j = 0; j < 8; j++) {
					const idx = (lcg() >>> 8) % rows;
					logits[idx] = Math.fround(logits[idx] + 6);
				}
				const tok = draw(distribution(logits, k.s, history, step, k.phase), k.seed, step);
				got.push(tok);
				if (tok !== end) history.push(tok);
			}
			expect(got).toEqual(expected[c]);
		});
	});
});
