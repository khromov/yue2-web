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

	test('refuses wrong types and the server’s limits', () => {
		const req = (r: object) => parseJob(body({ request: { ...defaultRequest(), ...r } }), cfg);
		expect(req({ style: 5 })).toMatchObject({ code: 'bad-request' });
		expect(req({ lyrics: 'x'.repeat(30_000) })).toMatchObject({ code: 'bad-request' });
		expect(req({ duration: cfg.maxDuration + 1 })).toMatchObject({ code: 'bad-request' });
		expect(req({ steps: cfg.maxSteps + 1 })).toMatchObject({ code: 'bad-request' });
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
});
