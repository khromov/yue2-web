import { describe, expect, test } from 'bun:test';
import { defaultRequest } from '../../src/lib/yue2/request';
import { config } from '../src/config';
import { parseJob } from '../src/request';

const cfg = { ...config, models: { 'ftw-4.6b': ['Q6_K'] }, decoders: ['rs-x3-v1' as const] };
const selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v1'
};
const body = (over: Record<string, unknown> = {}) => ({
	kind: 'generate',
	selection,
	request: defaultRequest(),
	...over
});

describe('parseJob', () => {
	test('takes the page’s default request', () => {
		const spec = parseJob(body(), cfg);
		expect('code' in spec).toBe(false);
	});

	test('copies only known fields', () => {
		const spec = parseJob(body({ request: { ...defaultRequest(), extra: 'x' }, junk: 1 }), cfg);
		if ('code' in spec) throw new Error(spec.error);
		expect('extra' in spec.request).toBe(false);
	});

	test('refuses what the server does not run', () => {
		const other = (s: object) => parseJob(body({ selection: { ...selection, ...s } }), cfg);
		expect(other({ model: 'yue2-3b' })).toMatchObject({ code: 'not-offered' });
		expect(other({ weights: 'Q8_0' })).toMatchObject({ code: 'not-offered' });
		expect(other({ decoder: 'map-vae' })).toMatchObject({ code: 'not-offered' });
		expect(other({ engine: 'onnx-webgpu' })).toMatchObject({ code: 'not-offered' });
		expect(other({ engine: 'mock', weights: 'mock' })).toMatchObject({ code: 'not-offered' });
		expect(
			parseJob(body({ selection: { ...selection, engine: 'mock', weights: 'mock' } }), {
				...cfg,
				allowMock: true
			})
		).not.toHaveProperty('code');
	});

	test('refuses wrong types', () => {
		const req = (r: object) => parseJob(body({ request: { ...defaultRequest(), ...r } }), cfg);
		expect(req({ style: 5 })).toMatchObject({ code: 'bad-request' });
		expect(req({ lyrics: 'x'.repeat(30_000) })).toMatchObject({ code: 'bad-request' });
		expect(req({ abcSampling: null })).toMatchObject({ code: 'bad-request' });
		expect(req({ semanticTokens: [1, -1] })).toMatchObject({ code: 'bad-request' });
		expect(req({ cot: 'nope' })).toMatchObject({ code: 'bad-request' });
		expect(
			parseJob(body({ kind: 'plan', request: { ...defaultRequest(), cot: 'off' } }), cfg)
		).toMatchObject({ code: 'bad-request' });
		expect(parseJob(body({ abcIds: [1, 2, 999_999] }), cfg)).toMatchObject({ code: 'bad-request' });
		expect(parseJob('nope', cfg)).toMatchObject({ code: 'bad-request' });
		expect(parseJob(body({ kind: 'other' }), cfg)).toMatchObject({ code: 'bad-request' });
	});

	test('names no model with a prototype key (a refusal, not a crash)', () => {
		for (const model of ['constructor', '__proto__', 'toString']) {
			expect(parseJob(body({ selection: { ...selection, model } }), cfg)).toMatchObject({
				code: 'not-offered'
			});
			expect(
				parseJob(body({ selection: { ...selection, engine: 'mock', weights: 'mock', model } }), {
					...cfg,
					allowMock: true
				})
			).toMatchObject({ code: 'not-offered' });
		}
	});

	test('holds a request to the server’s limits, and says so', () => {
		const small = {
			...cfg,
			maxDuration: 60,
			maxSteps: 32,
			maxScoreTokens: 1000,
			maxPlanRetries: 1
		};
		const r = defaultRequest();
		const spec = parseJob(
			body({
				request: {
					...r,
					duration: 200,
					steps: 64,
					planRetries: 5,
					abcSampling: { ...r.abcSampling, minTokens: 3000, maxTokens: 6000 },
					semanticTokens: Array.from({ length: 4000 }, () => 7)
				}
			}),
			small
		);
		if ('code' in spec) throw new Error(spec.error);
		expect(spec.request.duration).toBe(60);
		expect(spec.request.steps).toBe(32);
		expect(spec.request.planRetries).toBe(1);
		expect(spec.request.abcSampling).toMatchObject({ maxTokens: 1000, minTokens: 1000 });
		// a replay is as long as its tokens: 60 s are 1,500 frames
		expect(spec.request.semanticTokens).toHaveLength(1500);
		expect(spec.notes).toHaveLength(5);
		// within the limits: nothing changes, nothing said
		const fine = parseJob(body(), cfg);
		if ('code' in fine) throw new Error(fine.error);
		expect(fine.notes).toEqual([]);
	});
});
