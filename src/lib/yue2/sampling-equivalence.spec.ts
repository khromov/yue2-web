// distribution() (two streaming passes, a size-k heap, reusable penalty arrays) against
// distributionReference() (the former implementation: full arrays and a quickselect) on random
// cases: the candidates, their order, their float32 scores and the draws must be identical.
import { describe, expect, it } from 'vitest';
import { PHASES, type Phase } from './constants';
import { distribution, distributionReference, draw, type SamplingParams } from './sampling';

/** mulberry32: a seeded generator, so a failure replays. */
function rng(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

interface Case {
	logits: Float32Array;
	s: SamplingParams;
	history: number[];
	step: number;
	phase: Phase;
}

function randomCase(seed: number, nan = false): Case {
	const r = rng(seed);
	const phase: Phase = r() < 0.5 ? 'abc' : 'semantic';
	const ph = PHASES[phase];
	const logits = new Float32Array(ph.rows);
	// coarse values make ties common (top-k keeps them all); a few rows sit far above or at -inf
	const coarse = r() < 0.6;
	const scale = 1 + r() * 12;
	for (let i = 0; i < logits.length; i++) {
		const v = (r() * 2 - 1) * scale + (r() < 0.001 ? 25 * r() : 0);
		logits[i] = coarse ? Math.round(v * 2) / 2 : v;
		if (r() < 0.0005) logits[i] = -Infinity;
	}
	// the end token: sometimes the best row, sometimes tied with content
	const endRow = ph.end - ph.row0;
	const u = r();
	if (u < 0.2) logits[endRow] = 40;
	else if (u < 0.4) logits[endRow] = logits[ph.lo - ph.row0 + Math.floor(r() * 50)];
	if (nan) logits[ph.lo - ph.row0 + Math.floor(r() * (ph.hi - ph.lo))] = NaN;
	const temperatures = [0, 1, 1, 0.5, 0.93, 1.2, 1.5];
	const temperature = r() < 0.5 ? temperatures[Math.floor(r() * 7)] : Math.round(r() * 150) / 100;
	const topK = r() < 0.15 ? 1 : 1 + Math.floor(r() * 400);
	const topP = r() < 0.3 ? 1 : Math.max(0.01, Math.round(r() * 100) / 100);
	const repetitionPenalty = r() < 0.3 ? 1 : [1.1, 1.2, 0.9, 1.5, 2][Math.floor(r() * 5)];
	const penaltyWindow = 1 + Math.floor(r() * 100);
	// 20 strong rows (some tied, some negative) that the history penalizes, so penalties reorder
	// the top; the rest of the history is random content ids and ids outside the phase
	const best = Array.from({ length: 20 }, () => Math.floor(r() * (ph.hi - ph.lo)));
	for (const b of best)
		logits[b + ph.lo - ph.row0] = r() < 0.2 ? -0.5 : Math.round((scale + r() * 4) * 4) / 4;
	const history: number[] = [];
	const hl = Math.floor(r() * 150);
	for (let i = 0; i < hl; i++) {
		const w = r();
		history.push(
			w < 0.6
				? ph.lo + best[Math.floor(r() * best.length)]
				: w < 0.9
					? ph.lo + Math.floor(r() * (ph.hi - ph.lo))
					: Math.floor(r() * 184704)
		);
	}
	const minTokens = r() < 0.5 ? 0 : Math.floor(r() * 300);
	const step = Math.floor(r() * 300);
	return {
		logits,
		s: {
			temperature,
			topP,
			topK,
			repetitionPenalty,
			penaltyWindow,
			minTokens,
			maxTokens: Math.max(minTokens, 300)
		},
		history,
		step,
		phase
	};
}

function same(c: Case, seed: number) {
	const a = distribution(c.logits, c.s, c.history, c.step, c.phase);
	const b = distributionReference(c.logits, c.s, c.history, c.step, c.phase);
	expect(a.length).toBe(b.length);
	expect(Array.from(a.ids.subarray(0, a.length))).toEqual(Array.from(b.ids.subarray(0, b.length)));
	// float32 bits, so -0 / +0 and NaN payloads count
	expect(new Uint32Array(a.scores.buffer, 0, a.length)).toEqual(
		new Uint32Array(b.scores.buffer, 0, b.length)
	);
	if (b.length) expect(draw(a, seed, c.step)).toBe(draw(b, seed, c.step));
}

/** The two long checks: ~1-2 s on a laptop, past vitest's 5 s default on a shared CI runner. */
const HEAVY_MS = 30_000;

describe('distribution() equals the reference implementation', () => {
	it(
		'on 400 random cases (ties, penalties, temperatures 0-1.5, top-k 1-400, top-p, both phases)',
		() => {
			for (let i = 0; i < 400; i++) same(randomCase(1000 + i), i);
		},
		HEAVY_MS
	);

	it(
		'on the edges: top-k above the candidate count, top-p 1, no history, every id penalized',
		() => {
			for (let i = 0; i < 40; i++) {
				const c = randomCase(5000 + i);
				const ph = PHASES[c.phase];
				const variants: Partial<SamplingParams>[] = [
					{ topK: ph.hi - ph.lo + 5 },
					{ topK: 1, topP: 1 },
					{ topP: 1, temperature: 1 },
					{ temperature: 0 },
					{ repetitionPenalty: 1.3, penaltyWindow: 100 }
				];
				for (const v of variants) same({ ...c, s: { ...c.s, ...v } }, i);
				same({ ...c, history: [] }, i);
				same({ ...c, step: c.s.minTokens }, i);
			}
		},
		HEAVY_MS
	);

	it('with a NaN in the logits (the reference path)', () => {
		for (let i = 0; i < 20; i++) same(randomCase(9000 + i, true), i);
	});

	it('keeps no state between calls (penalties are cleared)', () => {
		const c = randomCase(77);
		const pen = { ...c, s: { ...c.s, repetitionPenalty: 1.5, penaltyWindow: 100, temperature: 1 } };
		const plain = { ...pen, s: { ...pen.s, repetitionPenalty: 1 } };
		same(pen, 1);
		same(plain, 2);
		same(pen, 3);
	});
});
