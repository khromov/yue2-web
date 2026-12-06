// Request-local sampling of the two AR stages: port of yue2.cpp src/sampling.h.
//
// Each stage is restricted to its slice of the vocabulary, its end token is banned below a floor
// of emitted tokens, the ids of a sliding window are penalized by their frequency, then the
// candidates are truncated by top-k (ties kept) and the nucleus. The draw reproduces
// torch.multinomial at an equal seed: an exponential race keyed by Philox on
// (seed, step, token id).

import { PHASES, type Phase } from './constants';
import { curandUniform, philox4x32_10, splitSeed } from './philox';

export interface SamplingParams {
	temperature: number;
	topP: number;
	topK: number;
	repetitionPenalty: number;
	penaltyWindow: number;
	minTokens: number;
	maxTokens: number;
}

export interface Candidates {
	ids: Int32Array;
	scores: Float32Array;
	length: number;
}

export function validateSampling(s: SamplingParams, stage: string): string | null {
	const ok =
		s.temperature >= 0 &&
		s.temperature <= 5 &&
		s.topP > 0 &&
		s.topP <= 1 &&
		s.topK >= 1 &&
		Number.isInteger(s.topK) &&
		s.repetitionPenalty > 0 &&
		s.penaltyWindow >= 1 &&
		s.penaltyWindow <= 100 &&
		s.minTokens >= 0 &&
		s.minTokens <= s.maxTokens &&
		s.maxTokens >= 1;
	return ok ? null : `${stage} sampling is outside the protocol bounds`;
}

/** k-th largest value of scores[0..n) (1-based k), by quickselect on a copy. */
function kthLargest(scores: Float32Array, n: number, k: number): number {
	const a = scores.slice(0, n);
	let lo = 0;
	let hi = n - 1;
	const target = k - 1;
	while (lo < hi) {
		const pivot = a[(lo + hi) >>> 1];
		let i = lo;
		let j = hi;
		while (i <= j) {
			while (a[i] > pivot) i++;
			while (a[j] < pivot) j--;
			if (i <= j) {
				const t = a[i];
				a[i] = a[j];
				a[j] = t;
				i++;
				j--;
			}
		}
		if (target <= j) hi = j;
		else if (target >= i) lo = i;
		else return a[target];
	}
	return a[target];
}

/**
 * Candidates that survive the phase mask, the end-token floor, the repetition penalty,
 * temperature, top-k and the nucleus, in descending score order.
 *
 * @param logits  LM-head rows of the phase, indexed from PHASES[phase].row0
 * @param history content ids emitted so far in this stage (end token excluded)
 * @param step    number of tokens drawn so far in this stage
 */
export function distribution(
	logits: Float32Array,
	s: SamplingParams,
	history: ArrayLike<number>,
	step: number,
	phase: Phase
): Candidates {
	const { lo, hi, end, row0 } = PHASES[phase];
	const nContent = hi - lo;
	const n = nContent + (step >= s.minTokens ? 1 : 0);
	const ids = new Int32Array(n);
	const scores = new Float32Array(n);
	for (let i = 0; i < nContent; i++) {
		ids[i] = lo + i;
		scores[i] = logits[lo + i - row0];
	}
	if (n > nContent) {
		ids[nContent] = end;
		scores[nContent] = logits[end - row0];
	}

	// Frequency penalty over the window, each id scored once at its first occurrence in it
	if (s.repetitionPenalty !== 1) {
		const first = Math.max(0, history.length - s.penaltyWindow);
		const counts = new Map<number, number>();
		for (let i = first; i < history.length; i++) {
			counts.set(history[i], (counts.get(history[i]) ?? 0) + 1);
		}
		const penalty = Math.fround(s.repetitionPenalty);
		for (const [id, freq] of counts) {
			const idx = id - lo;
			if (idx < 0 || idx >= nContent) continue;
			const alpha = Math.fround(Math.pow(penalty, freq));
			const v = scores[idx];
			scores[idx] = v < 0 ? Math.fround(v * alpha) : Math.fround(v / alpha);
		}
	}
	if (s.temperature !== 0 && s.temperature !== 1) {
		const t = Math.fround(s.temperature);
		for (let i = 0; i < n; i++) scores[i] = Math.fround(scores[i] / t);
	}

	if (s.temperature === 0) {
		let best = 0;
		for (let i = 1; i < n; i++) if (scores[i] > scores[best]) best = i;
		return { ids: Int32Array.of(ids[best]), scores: Float32Array.of(scores[best]), length: 1 };
	}

	// top-k keeps every candidate at or above the k-th score, ties included
	const k = Math.min(s.topK, n);
	const threshold = kthLargest(scores, n, k);
	const order: number[] = [];
	for (let i = 0; i < n; i++) if (scores[i] >= threshold) order.push(i);
	order.sort((a, b) => scores[b] - scores[a] || ids[a] - ids[b]);

	let kept = order.length;
	if (s.topP < 1) {
		// Nucleus over the surviving distribution; the best candidate always stays
		const top = scores[order[0]];
		let sum = 0;
		for (const i of order) sum += Math.exp(Math.fround(scores[i] - top));
		let cumulative = 0;
		for (let r = 0; r < order.length; r++) {
			// yue2.cpp compares against the float top_p widened to double
			if (r > 0 && cumulative > Math.fround(s.topP)) {
				kept = r;
				break;
			}
			cumulative += Math.exp(Math.fround(scores[order[r]] - top)) / sum;
		}
	}
	const outIds = new Int32Array(kept);
	const outScores = new Float32Array(kept);
	for (let r = 0; r < kept; r++) {
		outIds[r] = ids[order[r]];
		outScores[r] = scores[order[r]];
	}
	return { ids: outIds, scores: outScores, length: kept };
}

const philoxOut = new Uint32Array(4);

/**
 * One token draw, conformant with torch.multinomial(p, 1) at an equal seed: argmax of p / Exp(1),
 * each candidate drawing its exponential from its own Philox subsequence. drawIndex is the
 * stage's generator offset, one per token.
 */
export function draw(c: Candidates, seed: number, drawIndex: number): number {
	if (c.length === 0) {
		throw new Error('The model produced invalid logits (NaN): no token can be drawn.');
	}
	const top = c.scores[0];
	let sum = 0;
	for (let i = 0; i < c.length; i++) sum += Math.exp(Math.fround(c.scores[i] - top));
	const [seedLo, seedHi] = splitSeed(seed);
	const [idxLo, idxHi] = splitSeed(drawIndex);
	let best = c.ids[0];
	let ratio = -1;
	for (let i = 0; i < c.length; i++) {
		const r = philox4x32_10(idxLo, idxHi, c.ids[i], 0, seedLo, seedHi, philoxOut);
		const p = Math.fround(Math.exp(Math.fround(c.scores[i] - top)) / sum);
		const e = Math.fround(-Math.fround(Math.log(curandUniform(r[0]))));
		const ratioI = Math.fround(p / e);
		if (ratioI > ratio) {
			ratio = ratioI;
			best = c.ids[i];
		}
	}
	return best;
}

/** Classifier-free guidance mix of the stream logits, in place into `out`. */
export function mixGuidance(
	out: Float32Array,
	cond: Float32Array,
	uncond: Float32Array | null,
	styled: Float32Array | null,
	cfgScale: number,
	cfgLyrics: number
) {
	const n = out.length;
	if (!uncond) {
		out.set(cond);
		return;
	}
	const g = Math.fround(cfgScale);
	if (!styled) {
		for (let k = 0; k < n; k++) out[k] = uncond[k] + g * (cond[k] - uncond[k]);
		return;
	}
	const gl = Math.fround(cfgLyrics);
	for (let k = 0; k < n; k++) {
		out[k] = uncond[k] + g * (styled[k] - uncond[k]) + gl * (cond[k] - styled[k]);
	}
}
