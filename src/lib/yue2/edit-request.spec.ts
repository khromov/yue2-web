import { describe, expect, it } from 'vitest';
import {
	musicStreams,
	validateMusicJob,
	validateRenderJob,
	windowFrames,
	withoutEmphasis
} from './edit-request';
import type { Emphasis, MusicJob, RenderJob } from './edit-types';
import type { Selection } from './pipeline';
import { defaultRequest, type GenerateRequest } from './request';

const selection: Selection = {
	engine: 'webgpu-gguf',
	model: 'yue2-3b',
	weights: 'Q6_K',
	decoder: 'map-vae'
};
const request = (over: Partial<GenerateRequest> = {}): GenerateRequest => ({
	...defaultRequest(),
	style: 'folk, warm voice, cello',
	lyrics: '[Verse]\nOne line\n[Chorus]\nOne line\nAnother line\n',
	abc: 'X:1\nM:4/4\nK:C\nC4|\n',
	...over
});
const music = (over: Partial<MusicJob> = {}): MusicJob => ({
	selection,
	request: request(),
	...over
});
const render = (over: Partial<RenderJob> = {}): RenderJob => ({
	selection,
	request: request(),
	tokens: Array<number>(100).fill(5),
	...over
});
const as = <T>(v: unknown) => v as T;

describe('windowFrames', () => {
	it('cuts margins, sound and what the decoder hears at the song’s ends', () => {
		const at = (from: number, to: number, margin?: number) => {
			const f = windowFrames({ from, to, margin }, 1000);
			return [f.lo, f.hi, f.audioFrom, f.audioTo, f.decodeFrom, f.decodeTo];
		};
		// 12 s painted, 1 s heard, 60 frames more decoded
		expect(at(400, 500)).toEqual([100, 800, 375, 525, 315, 585]);
		expect(at(0, 30)).toEqual([0, 330, 0, 55, 0, 115]);
		expect(at(990, 1000)).toEqual([690, 1000, 965, 1000, 905, 1000]);
		// a short margin: no more than was painted
		expect(at(400, 500, 70)).toEqual([330, 570, 375, 525, 330, 570]);
		expect(at(400, 500, 10)).toEqual([390, 510, 390, 510, 390, 510]);
		expect(at(400, 500, 0)).toEqual([400, 500, 400, 500, 400, 500]);
	});

	it('takes the whole song without a window', () => {
		expect(windowFrames(undefined, 70)).toEqual({
			from: 0,
			to: 70,
			lo: 0,
			hi: 70,
			audioFrom: 0,
			audioTo: 70,
			decodeFrom: 0,
			decodeTo: 70
		});
	});
});

describe('withoutEmphasis', () => {
	const req = request();
	it('takes out a tag with its comma, and every line that reads so', () => {
		const tag = (text: string) => withoutEmphasis(req, { kind: 'tag', text })?.style;
		expect(tag('folk')).toBe('warm voice, cello');
		expect(tag('warm voice')).toBe('folk, cello');
		expect(tag('cello')).toBe('folk, warm voice');
		expect(withoutEmphasis(req, { kind: 'line', text: 'One line' })).toEqual({
			style: req.style,
			lyrics: '[Verse]\n[Chorus]\nAnother line\n'
		});
	});

	it('takes a tag out however it is written, and a line only as it is', () => {
		const twice = { style: 'Cello, folk, cello', lyrics: 'One line\none line' };
		const without = (kind: Emphasis['kind'], text: string) =>
			withoutEmphasis(twice, { kind, text });
		expect(without('tag', 'cello')?.style).toBe('folk');
		expect(without('tag', ' CELLO ')?.style).toBe('folk');
		expect(without('line', 'one line')?.lyrics).toBe('One line');
	});

	it('knows whole tags and lines only', () => {
		expect(withoutEmphasis(req, { kind: 'tag', text: 'warm' })).toBeNull();
		expect(withoutEmphasis(req, { kind: 'line', text: 'line' })).toBeNull();
		// a tag is not looked for in the lyrics
		expect(withoutEmphasis(req, { kind: 'tag', text: 'One line' })).toBeNull();
	});
});

describe('validateMusicJob', () => {
	it('takes a job with everything in it', () => {
		const job = music({
			abcIds: [1, 2],
			keep: [0, 32767],
			guidance: [
				{ from: 0, cfgScale: -1, cfgLyrics: null },
				{ from: 10, cfgScale: 2, cfgLyrics: 0 }
			],
			emphasis: [{ kind: 'line', text: 'Another line', weight: -2 }]
		});
		expect(validateMusicJob(job)).toBeNull();
		// a score is no use without the mode for it, nor missed
		expect(validateMusicJob(music({ request: request({ cot: 'off', abc: '' }) }))).toBeNull();
	});

	it('says what is wrong with each field', () => {
		const span = { cfgScale: 2, cfgLyrics: null };
		const item: Emphasis = { kind: 'tag', text: 'folk', weight: 1 };
		const cases: [Partial<MusicJob>, RegExp][] = [
			[{ selection: { ...selection, weights: '' } }, /must be named/],
			[{ request: request({ duration: 0 }) }, /at least one second/],
			[{ request: request({ abc: ' ' }) }, /written to a score/],
			[{ request: request({ abc: '' }), abcIds: [4] }, /without the score/],
			[{ abcIds: [151643] }, /not valid text tokens/],
			[{ keep: [32768] }, /tokens to keep/],
			[{ keep: [1.5] }, /tokens to keep/],
			[{ keep: as('12') }, /tokens to keep/],
			[{ guidance: as({}) }, /list of spans/],
			[{ guidance: [{ from: 1, ...span }] }, /in order, the first from frame 0/],
			[{ guidance: [{ from: 0.5, ...span }] }, /whole music frame/],
			[
				{
					guidance: [
						{ from: 0, ...span },
						{ from: 9, ...span },
						{ from: 9, ...span }
					]
				},
				/in order/
			],
			[{ guidance: [{ from: 0, cfgScale: 0, cfgLyrics: null }] }, /^Guidance must be in/],
			[{ guidance: [{ from: 0, cfgScale: 2, cfgLyrics: 11 }] }, /^Lyrics guidance must be in/],
			[{ emphasis: as('folk') }, /list of tags and lines/],
			[{ emphasis: [{ ...item, kind: as('word') }] }, /Only a style tag or a line/],
			[{ emphasis: [{ ...item, text: ' ' }] }, /must name its tag/],
			[{ emphasis: [{ ...item, weight: NaN }] }, /weight/],
			[{ emphasis: [{ ...item, weight: 11 }] }, /weight/],
			[{ emphasis: [{ ...item, text: 'jazz' }] }, /no tag “jazz”/],
			[{ emphasis: [{ kind: 'line', text: 'Gone', weight: 1 }] }, /no line “Gone”/],
			[{ emphasis: [item, { ...item, text: ' folk' }] }, /“folk” is emphasised twice/],
			[{ emphasis: [item, { ...item, text: 'Folk' }] }, /“Folk” is emphasised twice/]
		];
		for (const [over, message] of cases)
			expect(validateMusicJob(music(over)), JSON.stringify(over)).toMatch(message);
	});

	it('holds the streams to what an engine decodes at once', () => {
		const style = 'a, b, c, d, e, f, g, h';
		const emphasis = style.split(', ').map((text) => ({ kind: 'tag' as const, text, weight: 1 }));
		const count = (n: number, over: Partial<GenerateRequest>) => {
			const job = music({ request: request({ style, ...over }), emphasis: emphasis.slice(0, n) });
			return [musicStreams(job).count, validateMusicJob(job)];
		};
		// 3 of the guidance and 5 more; 7 more without guidance
		expect(count(5, {})).toEqual([8, null]);
		expect(count(7, { cfgScale: 1, cfgLyrics: null })).toEqual([8, null]);
		const [n, problem] = count(7, {});
		expect(n).toBe(10);
		expect(problem).toMatch(/needs 10 guidance streams and there is room for 8: emphasise 2 fewer/);
	});
});

describe('musicStreams', () => {
	it('are for the spans that a new token can fall in, by the budget that holds', () => {
		const guidance = [
			{ from: 0, cfgScale: 1, cfgLyrics: null },
			{ from: 100, cfgScale: 2, cfgLyrics: null },
			{ from: 200, cfgScale: 2, cfgLyrics: 1 }
		];
		const { semanticSampling } = defaultRequest();
		const count = (duration: number, maxTokens: number, end?: number, keep?: number[]) => {
			const sampling = { ...semanticSampling, maxTokens };
			const job = music({
				request: request({ duration, semanticSampling: sampling }),
				guidance,
				keep
			});
			return musicStreams(job, end).count;
		};
		expect(count(480, 9000)).toBe(3);
		expect(count(8, 9000)).toBe(2);
		expect(count(480, 200)).toBe(2);
		expect(count(480, 100)).toBe(1);
		// one window of the sound stage beside the prompt may hold less than both
		expect(count(480, 9000, 200)).toBe(2);
		expect(count(480, 9000, 201)).toBe(3);
		// the kept ones count in it
		expect(count(480, 9000, 200, Array<number>(100).fill(5))).toBe(2);
	});
});

describe('validateRenderJob', () => {
	it('takes a whole song, a window, and one with its known latents', () => {
		const known = new Float32Array(30 * 64).fill(NaN, 10 * 64, 20 * 64);
		expect(validateRenderJob(render())).toBeNull();
		expect(validateRenderJob(render({ window: { from: 0, to: 100 } }))).toBeNull();
		expect(
			validateRenderJob(render({ window: { from: 10, to: 20, margin: 10, known } }))
		).toBeNull();
		// as a replay: tokens need no words, and the request's own tokens are not looked at
		const bare = request({ style: '', lyrics: '', abc: '', semanticTokens: [-1] });
		expect(validateRenderJob(render({ request: bare }))).toBeNull();
	});

	it('says what is wrong with each field', () => {
		const known = (frames: number) => new Float32Array(frames * 64);
		const cases: [Partial<RenderJob>, RegExp][] = [
			[{ tokens: [] }, /tokens to paint are missing/],
			[{ tokens: [32768] }, /not valid codec values/],
			[{ selection: as(undefined) }, /must be named/],
			[{ request: request({ steps: 0 }) }, /Steps/],
			[{ request: request({ abc: '' }), abcIds: [4] }, /without the score/],
			[{ window: as(3) }, /where it starts and ends/],
			[{ window: { from: 5, to: 5 } }, /start before it ends/],
			[{ window: { from: -1, to: 5 } }, /start before it ends/],
			[{ window: { from: 0, to: 5.5 } }, /whole music frames/],
			[{ window: { from: 0, to: 101 } }, /ends at frame 101, after the song \(100 frames\)/],
			[{ window: { from: 0, to: 5, margin: -1 } }, /margin/],
			[{ window: { from: 0, to: 5, known: as([1]) } }, /32-bit floats/],
			// cut at the song's start: 20 frames, not 30
			[
				{ window: { from: 0, to: 10, margin: 10, known: known(30) } },
				/hold 1920 values; frames 0 to 20 need 1280/
			],
			[
				{ window: { from: 5, to: 10, margin: 5, known: known(15).fill(Infinity, 0, 1) } },
				/broken value/
			]
		];
		for (const [over, message] of cases)
			expect(validateRenderJob(render(over)), JSON.stringify(over)).toMatch(message);
	});
});
