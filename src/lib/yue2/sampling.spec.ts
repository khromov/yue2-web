import { describe, expect, it } from 'vitest';
import { ABC_END, CODEC_OFFSET, MUSIC_END, PHASES } from './constants';
import { defaultRequest, RUACH_ABC, RUACH_SEMANTIC, validateRequest } from './request';
import { distribution, draw, mixGuidance, validateSampling, type SamplingParams } from './sampling';

const base: SamplingParams = {
	temperature: 1,
	topP: 1,
	topK: 5,
	repetitionPenalty: 1,
	penaltyWindow: 100,
	minTokens: 0,
	maxTokens: 100
};

function semanticLogits(set: Record<number, number>): Float32Array {
	const l = new Float32Array(PHASES.semantic.rows).fill(-10);
	for (const [id, v] of Object.entries(set)) l[Number(id) - PHASES.semantic.row0] = v;
	return l;
}

describe('distribution', () => {
	it('keeps top-k with ties, in descending order', () => {
		const c = CODEC_OFFSET;
		const l = semanticLogits({ [c]: 5, [c + 1]: 4, [c + 2]: 4, [c + 3]: 3 });
		const d = distribution(l, { ...base, topK: 2 }, [], 0, 'semantic');
		expect([...d.ids]).toEqual([c, c + 1, c + 2]);
	});

	it('bans the end token below min_tokens', () => {
		const l = semanticLogits({ [MUSIC_END]: 50 });
		expect([...distribution(l, { ...base, minTokens: 3 }, [], 2, 'semantic').ids]).not.toContain(
			MUSIC_END
		);
		expect(distribution(l, { ...base, minTokens: 3 }, [], 3, 'semantic').ids[0]).toBe(MUSIC_END);
	});

	it('penalizes by frequency inside the window only', () => {
		const c = CODEC_OFFSET;
		const l = semanticLogits({ [c]: 2, [c + 1]: -2 });
		const s = { ...base, topK: 100, repetitionPenalty: 2, penaltyWindow: 3, temperature: 0.5 };
		const history = [c + 1, c, c, c + 1]; // window = last 3: c, c, c+1
		const d = distribution(l, s, history, 4, 'semantic');
		const score = (id: number) => d.scores[[...d.ids].indexOf(id)];
		expect(score(c)).toBeCloseTo(2 / 4 / 0.5); // divided by 2^2, then by the temperature
		expect(score(c + 1)).toBeCloseTo((-2 * 2) / 0.5); // multiplied by 2^1
	});

	it('temperature 0 is the argmax', () => {
		const l = new Float32Array(PHASES.abc.rows).fill(0);
		l[123] = 3;
		const d = distribution(l, { ...base, temperature: 0 }, [], 0, 'abc');
		expect([...d.ids]).toEqual([123]);
	});

	it('the nucleus keeps the best candidate and stops past top_p', () => {
		const c = CODEC_OFFSET;
		const l = semanticLogits({ [c]: 10, [c + 1]: 0, [c + 2]: 0 });
		expect([...distribution(l, { ...base, topP: 0.5 }, [], 0, 'semantic').ids]).toEqual([c]);
	});

	it('abc phase windows ABC_END after the text range', () => {
		const l = new Float32Array(PHASES.abc.rows).fill(-5);
		l[ABC_END] = 9;
		expect(distribution(l, base, [], 0, 'abc').ids[0]).toBe(ABC_END);
	});
});

describe('draw', () => {
	it('is deterministic per (seed, step) and follows the distribution', () => {
		const c = CODEC_OFFSET;
		const l = semanticLogits({ [c]: 1, [c + 1]: 1, [c + 2]: 1, [c + 3]: 1 });
		const d = distribution(l, { ...base, topK: 4 }, [], 0, 'semantic');
		expect(draw(d, 42, 7)).toBe(draw(d, 42, 7));
		const counts = new Map<number, number>();
		for (let step = 0; step < 4000; step++) {
			const id = draw(d, 1234, step);
			counts.set(id, (counts.get(id) ?? 0) + 1);
		}
		for (const id of d.ids) expect(counts.get(id)! / 4000).toBeGreaterThan(0.2);
	});
});

describe('mixGuidance', () => {
	it('single and dual guidance agree when the scales are equal', () => {
		const C = Float32Array.of(1, 2, 3);
		const U = Float32Array.of(0, 1, 1);
		const S = Float32Array.of(0.5, 1, 2);
		const a = new Float32Array(3);
		const b = new Float32Array(3);
		mixGuidance(a, C, U, null, 2.4, 2.4);
		mixGuidance(b, C, U, S, 2.4, 2.4);
		for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], 5);
	});
});

describe('validateSampling', () => {
	it('takes the presets', () => {
		expect(validateSampling(RUACH_ABC, 'Score')).toBeNull();
		expect(validateSampling(RUACH_SEMANTIC, 'Music token')).toBeNull();
	});

	it('wants a finite number in every field: a cleared field (null) is not 0', () => {
		for (const key of Object.keys(RUACH_ABC) as (keyof SamplingParams)[]) {
			for (const value of [null, undefined, NaN, Infinity, '1', true]) {
				const s: SamplingParams = { ...RUACH_ABC, [key]: value };
				expect([key, value, validateSampling(s, 'Score')]).toEqual([
					key,
					value,
					'Score sampling is outside the protocol bounds'
				]);
			}
		}
	});

	it('stops a run whose sampling field was cleared, with the message the UI translates', () => {
		const cleared = defaultRequest();
		(cleared.semanticSampling as unknown as Record<string, unknown>).temperature = null;
		expect(validateRequest(cleared)).toBe('Music token sampling is outside the protocol bounds');
	});
});
