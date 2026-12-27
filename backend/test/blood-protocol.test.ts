import { describe, expect, test } from 'bun:test';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';
import { defaultRequest } from '../../src/lib/yue2/request';
import { BloodProgress, fallbackOf } from '../src/blood-progress';
import { emphasisOf, guidanceSpans, parseReport, requestFile } from '../src/blood-protocol';

const request = { ...defaultRequest(), lmSeed: 11, seed: 12 };
const file = (over: Partial<typeof request> = {}) =>
	JSON.parse(requestFile({ ...request, ...over })) as Record<string, unknown>;

describe('the request the Blood engine reads', () => {
	test('says everything in the engine’s names: its own defaults are others', () => {
		expect(file()).toMatchObject({
			style: request.style,
			lyrics: request.lyrics,
			cot: 'full',
			duration: 30.02,
			cfg_scale: 2.4,
			cfg_lyrics: 1.6,
			steps: 48,
			solver: 'multistep',
			lm_seed: 11,
			seed: 12,
			score_guard: true,
			plan_retries: 2,
			output_format: 'wav32',
			semantic_sampling: {
				temperature: 0.92,
				top_p: 0.95,
				top_k: 100,
				repetition_penalty: 1.3,
				penalty_window: 100,
				min_tokens: 750,
				max_tokens: 12000
			}
		});
	});

	test('asks for as many music frames as the web counts in the same length', () => {
		// music_budget in blood/core/pipeline.blood: the length as a 32-bit float, times 25
		const counted = (duration: unknown) =>
			Math.trunc(Math.fround(Math.fround(duration as number) * 25));
		const off: number[] = [];
		const check = (seconds: number) => {
			if (counted(file({ duration: seconds }).duration) !== Math.floor(seconds * 25))
				off.push(seconds);
		};
		for (let frames = 25; frames <= 12_000; frames++) check(frames / 25);
		for (let bpm = 60; bpm <= 180; bpm += 5)
			for (let bars = 1; bars <= 100; bars++) check((bars * 4 * 60) / bpm);
		check(3600);
		expect(off).toEqual([]);
		// left as it is, 67.2 s (21 bars at 75 BPM) would be a frame short
		expect([counted(67.2), Math.floor(67.2 * 25)]).toEqual([1679, 1680]);
	});

	test('resolves the guidance the web leaves open', () => {
		// the protocol's default: none with a score, 1.01 without
		expect(file({ cfgScale: -1, cfgLyrics: null })).toMatchObject({ cfg_scale: 1, cfg_lyrics: 1 });
		expect(file({ cfgScale: -1, cfgLyrics: null, cot: 'off' })).toMatchObject({
			cfg_scale: 1.01,
			cfg_lyrics: 1.01
		});
		expect(file({ cfgScale: 2, cfgLyrics: null })).toMatchObject({ cfg_scale: 2, cfg_lyrics: 2 });
		expect(file({ cfgScale: 2, cfgLyrics: 0 })).toMatchObject({ cfg_scale: 2, cfg_lyrics: 0 });
		const guidance = [
			{ from: 0, cfgScale: 2, cfgLyrics: null },
			{ from: 100, cfgScale: -1, cfgLyrics: 3 }
		];
		expect(guidanceSpans({ request, guidance })).toEqual([
			{ from: 0, cfg_scale: 2, cfg_lyrics: 2 },
			{ from: 100, cfg_scale: 1, cfg_lyrics: 3 }
		]);
		expect(guidanceSpans({ request })).toEqual([]);
	});

	test('says an emphasis by what the prompt is without it', () => {
		const song = { ...request, style: 'Folk, cello \ud800, sax', lyrics: 'One\nTwo' };
		const emphasis = [
			{ kind: 'tag' as const, text: 'folk', weight: 2 },
			{ kind: 'line' as const, text: 'Two', weight: -0.5 },
			{ kind: 'tag' as const, text: 'sax', weight: 0 }
		];
		expect(emphasisOf({ request: song, emphasis })).toEqual([
			{ style: 'cello \ufffd, sax', lyrics: 'One\nTwo', weight: 2 },
			{ style: 'Folk, cello \ufffd, sax', lyrics: 'One', weight: -0.5 }
		]);
		expect(emphasisOf({ request: song })).toEqual([]);
	});

	test('refuses seeds that aren’t drawn, and leaves no broken text', () => {
		expect(() => requestFile({ ...request, seed: -1 })).toThrow('seeds');
		// a lone surrogate would make the whole request invalid to the engine
		expect(file({ lyrics: 'la \ud800 la' }).lyrics).toBe('la \ufffd la');
	});

	test('a replay without its score is one of a song made without', () => {
		expect(file({ semanticTokens: [4, 5], abc: ' ' })).toMatchObject({
			semantic_tokens: '4,5',
			cot: 'off',
			abc: ''
		});
		expect(file({ semanticTokens: [4], abc: 'X:1' })).toMatchObject({ cot: 'full', abc: 'X:1' });
	});
});

describe('the Blood engine’s reports', () => {
	test('are taken apart, and what is none is left', () => {
		expect(parseReport('"Stopped"')).toEqual({ type: 'Stopped', body: null });
		expect(parseReport('{"Failed":{"why":"no"}}')).toEqual({ type: 'Failed', body: { why: 'no' } });
		for (const line of ['', 'warming up', '{}', 'null', '3', '{"Later":{}}', '"toString"'])
			expect(parseReport(line)).toBeNull();
	});

	test('become the pipeline’s events, with its stages, labels and timings', () => {
		const events: PipelineEvent[] = [];
		let now = 0;
		const p = new BloodProgress(
			(e) => events.push(e),
			false,
			() => now
		);
		const say = (line: unknown) => p.take(parseReport(JSON.stringify(line))!);
		say({ Begin: { stage: 'Open' } });
		say({ Begin: { stage: 'Score' } });
		now = 10;
		say({ Score: { text: 'X:1\nbad', fresh: true } });
		say({ Note: { text: 'broken' } });
		say({ Score: { text: 'X:1', fresh: true } });
		say({ Score: { text: '\nK:C', fresh: false } });
		say({ Progress: { stage: 'Score', done: 7, total: 90 } });
		now = 40;
		say({ Begin: { stage: 'Music' } });
		expect(events).toEqual([
			{ type: 'stage', stage: 'engine', label: 'Starting the engine' },
			{ type: 'stage', stage: 'score', label: 'Writing the score' },
			{ type: 'score', text: 'X:1\nbad' },
			{ type: 'log', message: 'broken' },
			{ type: 'stage', stage: 'score', label: 'Writing the score again (try 2)' },
			{ type: 'score', text: 'X:1' },
			{ type: 'score', text: 'X:1\nK:C' },
			{ type: 'progress', stage: 'score', done: 7, total: 90 },
			{ type: 'stage', stage: 'music', label: 'Writing the musical tokens' }
		]);
		expect(p.attempts).toBe(2);
		now = 45;
		p.end();
		expect(p.timings).toEqual({ score: { ms: 40, units: 7 }, music: { ms: 5, units: 0 } });
	});

	test('a job that brings its tokens reads them', () => {
		const events: PipelineEvent[] = [];
		new BloodProgress((e) => events.push(e), true).take(
			parseReport('{"Begin":{"stage":"Music"}}')!
		);
		expect(events).toEqual([
			{ type: 'stage', stage: 'music', label: 'Reading the musical tokens' }
		]);
	});
});

test('a fallback has no path in it, also where a folder’s name has spaces', () => {
	const of = (detail: string) => fallbackOf({ why: 'SelfTest', detail, missing: null }).detail;
	expect(of('the attention: ours round differently')).toBe('the attention: ours round differently');
	expect(
		of(
			'the norms of a step: cannot read the shader x.spv in /home/al/My Songs/spirv; the attention: ours'
		)
	).toBe(
		'the norms of a step: cannot read the shader x.spv in [a server path]; the attention: ours'
	);
	expect(of('cannot open C:\\Users\\Al Ice\\my file.spv')).toBe('cannot open [a server path]');
	expect(
		fallbackOf({ why: 'Gpu', detail: 'no matrix units', missing: '/secret/yue2-ggml.so' })
	).toEqual({ why: 'gpu', detail: 'no matrix units', engine: 'own' });
});
