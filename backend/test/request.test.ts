import { describe, expect, test } from 'bun:test';
import type { Selection } from '../../src/lib/yue2/pipeline';
import { defaultRequest } from '../../src/lib/yue2/request';
import { config } from '../src/config';
import { packRender } from '../../src/lib/remote/codec';
import { parseJob } from '../src/request';

const cfg = { ...config, models: { 'ftw-4.6b': ['Q6_K'] }, decoders: ['rs-x3-v2' as const] };
const selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v2'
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

describe('parseJob, the studio’s jobs', () => {
	const abc = 'X:1\nM:4/4\nK:G\nG4 B4 |';
	const request = { ...defaultRequest(), abc, duration: 8 };
	const music = (over: Record<string, unknown> = {}, engine: 'webgpu' | 'blood' = 'webgpu') =>
		parseJob(body({ kind: 'music', request, ...over }), { ...cfg, engine });
	const tokens = Array.from({ length: 200 }, (_, i) => i);
	const render = (over: Record<string, unknown> = {}) =>
		parseJob(body({ kind: 'render', request, tokens, ...over }), cfg);
	const bad = { code: 'bad-request' };

	test('takes a music job with all it can have, and only what it knows', () => {
		const job = {
			keep: [1, 2, 3],
			abcIds: [55, 25],
			guidance: [
				{ from: 0, cfgScale: 2, cfgLyrics: null },
				{ from: 50, cfgScale: 2, cfgLyrics: 3 }
			],
			emphasis: [{ kind: 'tag', text: 'cello', weight: -1 }]
		};
		const spec = music({
			...job,
			guidance: job.guidance.map((g) => ({ ...g, junk: 1 })),
			request: { ...request, semanticTokens: [9] },
			tokens
		});
		if ('code' in spec) throw new Error(spec.error);
		expect(spec).toEqual({ kind: 'music', selection, request, ...job, notes: [] } as typeof spec);
	});

	test('refuses music it can’t write as asked', () => {
		expect(music()).not.toHaveProperty('code');
		expect(music({ request: { ...request, abc: '' } })).toMatchObject(bad);
		expect(music({ request: { ...request, abc: '', cot: 'off' } })).not.toHaveProperty('code');
		expect(music({ keep: [32768] })).toMatchObject(bad);
		expect(music({ keep: 'all' })).toMatchObject(bad);
		// 8 s are 200 frames: with 199 kept nothing can be written
		expect(music({ keep: tokens.slice(0, 198) })).not.toHaveProperty('code');
		expect(music({ keep: tokens.slice(0, 199) })).toMatchObject(bad);
		const spans = (...from: unknown[]) =>
			music({ guidance: from.map((f) => ({ from: f, cfgScale: 2, cfgLyrics: null })) });
		expect(spans(0, 10)).not.toHaveProperty('code');
		for (const from of [[5], [0, 10, 10], [0, 9, 4], [0, 1.5], ['0'], [-1]])
			expect(spans(...from)).toMatchObject(bad);
		expect(music({ guidance: [{ from: 0, cfgScale: 99, cfgLyrics: null }] })).toMatchObject(bad);
		expect(music({ guidance: [{ from: 0, cfgScale: 2 }] })).toMatchObject(bad);
		expect(music({ guidance: [null] })).toMatchObject(bad);
		expect(music({ emphasis: [{ kind: 'word', text: 'cello', weight: 1 }] })).toMatchObject(bad);
		expect(music({ emphasis: [{ kind: 'tag', text: 'kazoo', weight: 1 }] })).toMatchObject(bad);
	});

	test('an emphasis is the WebGPU engine’s alone', () => {
		const emphasis = [{ kind: 'tag', text: 'cello', weight: 1 }];
		expect(music({ emphasis }, 'webgpu')).not.toHaveProperty('code');
		const refusal = music({ emphasis }, 'blood');
		expect(refusal).toMatchObject({ code: 'not-offered' });
		expect((refusal as { error: string }).error).toContain('Blood');
		expect(music({ emphasis: [] }, 'blood')).not.toHaveProperty('code');
	});

	test('Blood runs no mock, whatever the server allows', () => {
		const mock = body({ selection: { ...selection, engine: 'mock', weights: 'mock' } });
		expect(parseJob(mock, { ...cfg, allowMock: true, engine: 'blood' })).toMatchObject({
			code: 'not-offered'
		});
	});

	test('takes a render, and a window with its known latents back in place', () => {
		const whole = render();
		if ('code' in whole || whole.kind !== 'render') throw new Error('refused');
		expect(whole.tokens).toEqual(tokens);
		expect(whole.window).toBeUndefined();
		// a replay's rule: with tokens neither words nor style nor a score are needed
		expect(render({ request: { ...request, style: '', lyrics: '', abc: '' } })).not.toHaveProperty(
			'code'
		);
		const known = Float32Array.from({ length: 40 * 64 }, (_, i) => i / 8);
		const window = { from: 0, to: 30, margin: 10, known };
		const spec = parseJob(
			packRender({ selection: selection as Selection, request, tokens, window }),
			cfg
		);
		if ('code' in spec || spec.kind !== 'render') throw new Error('refused');
		expect(spec.window).toMatchObject({ from: 0, to: 30, margin: 10 });
		expect(spec.window!.known).toHaveLength(40 * 64);
		expect(spec.window!.known!.subarray(30 * 64)).toEqual(known.subarray(30 * 64));
	});

	test('refuses a render that doesn’t fit its song', () => {
		expect(render({ tokens: [] })).toMatchObject(bad);
		expect(render({ tokens: [1, 40000] })).toMatchObject(bad);
		const window = (w: object) => render({ window: { from: 50, to: 60, margin: 5, ...w } });
		expect(window({})).not.toHaveProperty('code');
		for (const w of [
			{ from: 60 },
			{ to: 201 },
			{ from: -1 },
			{ from: 50.5 },
			{ margin: -1 },
			{ margin: undefined },
			{ known: 'AAAA' },
			{ known: '*' },
			{ known: [1, 2] },
			{ known: Buffer.from(new Float32Array(640).fill(NaN).buffer).toString('base64') }
		])
			expect([w, window(w)]).toMatchObject([w, bad]);
		// never cut to this server's limit: the editor's sound must be as long as its tokens
		const long = parseJob(body({ kind: 'render', request, tokens }), { ...cfg, maxDuration: 7 });
		expect(long).toMatchObject(bad);
	});
});
