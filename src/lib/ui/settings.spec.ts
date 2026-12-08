import { describe, expect, it } from 'vitest';
import type { Selection } from '../yue2/pipeline';
import { defaultRequest, type GenerateRequest } from '../yue2/request';
import {
	defaultSelection,
	defaultSettings,
	mergeSettings,
	settingsDiff,
	validRequest,
	validSelection
} from './settings';

/** Stored and read back, as localStorage does. */
const roundTrip = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe('settingsDiff', () => {
	it('is nothing for the defaults, as built again or read back from storage', () => {
		expect(settingsDiff(defaultSettings(), defaultSettings())).toBeUndefined();
		expect(settingsDiff(roundTrip(defaultSettings()), defaultSettings())).toBeUndefined();
	});

	it('ignores key order, and fields that are undefined or the defaults lack', () => {
		const d = defaultSettings();
		const reordered = {
			keepSeeds: d.keepSeeds,
			request: Object.fromEntries(Object.entries(d.request).reverse()),
			selection: { decoder: 'rs-x3-v1', weights: 'Q6_K', model: 'ftw-4.6b', engine: 'webgpu-gguf' },
			mode: d.mode
		};
		expect(settingsDiff(reordered, defaultSettings())).toBeUndefined();
		const extra = { ...d, request: { ...d.request, semanticTokens: [1, 2], fast: undefined } };
		expect(settingsDiff({ ...extra, old: 1 }, defaultSettings())).toBeUndefined();
	});

	it('keeps only what differs, nested sampling parameters field by field', () => {
		const d = defaultSettings();
		const changed = {
			...d,
			mode: 'pro',
			selection: { ...d.selection, model: 'yue2-3b' },
			request: {
				...d.request,
				lyrics: 'La la',
				duration: 60,
				fast: false,
				abcSampling: { ...d.request.abcSampling, topK: 1 }
			}
		};
		expect(settingsDiff(changed, defaultSettings())).toEqual({
			mode: 'pro',
			selection: { model: 'yue2-3b' },
			request: { lyrics: 'La la', duration: 60, fast: false, abcSampling: { topK: 1 } }
		});
		expect(settingsDiff({ ...d, keepSeeds: true }, defaultSettings())).toEqual({
			keepSeeds: true
		});
	});

	it('compares values as stored: NaN and null alike, decimals exactly', () => {
		const d = defaultSettings();
		const cleared = { ...d, request: { ...d.request, cfgLyrics: NaN } };
		const diff = settingsDiff(cleared, defaultSettings());
		expect(roundTrip(diff)).toEqual({ request: { cfgLyrics: null } });
		const read = mergeSettings(defaultSettings(), roundTrip(diff));
		expect(settingsDiff(read, defaultSettings())).toEqual({ request: { cfgLyrics: null } });
		const nudged = { ...d, request: { ...d.request, cfgScale: 2.4000001 } };
		expect(settingsDiff(nudged, defaultSettings())).toEqual({ request: { cfgScale: 2.4000001 } });
	});
});

describe('mergeSettings', () => {
	it('puts a diff over the current defaults, and gives back what was diffed', () => {
		const d = defaultSettings();
		const mine = {
			...d,
			mode: 'pro' as const,
			request: {
				...d.request,
				lyrics: 'La la',
				semanticSampling: { ...d.request.semanticSampling, temperature: 0.5 }
			}
		};
		const stored = roundTrip(settingsDiff(mine, defaultSettings()));
		expect(mergeSettings(defaultSettings(), stored)).toEqual(mine);
	});

	it('lets fields left at their defaults follow new defaults', () => {
		const stored = { request: { lyrics: 'La la' } };
		const newer = defaultSettings();
		newer.request.style = 'a new default style';
		newer.request.abcSampling.topK = 7;
		const merged = mergeSettings(newer, stored);
		expect(merged.request.style).toBe('a new default style');
		expect(merged.request.abcSampling.topK).toBe(7);
		expect(merged.request.lyrics).toBe('La la');
	});

	it('drops fields the defaults lack, and ignores what isn’t an object where one is due', () => {
		const merged = mergeSettings(defaultSettings(), {
			old: 1,
			request: { renamed: 2, semanticTokens: [1, 2, 3], abcSampling: 'corrupt' },
			selection: null
		});
		expect(merged).toEqual(defaultSettings());
		expect(mergeSettings(defaultSettings(), 'corrupt')).toEqual(defaultSettings());
		expect(mergeSettings(defaultSettings(), null)).toEqual(defaultSettings());
	});

	it('reads a whole copy saved before diffs, which diffs down to what differs', () => {
		const old = { ...roundTrip(defaultSettings())!, mode: 'pro', gone: true } as Record<
			string,
			unknown
		>;
		const merged = mergeSettings(defaultSettings(), old);
		expect(settingsDiff(merged, defaultSettings())).toEqual({ mode: 'pro' });
	});
});

describe('validRequest', () => {
	const d = defaultRequest();
	const with_ = (fields: Partial<Record<keyof GenerateRequest, unknown>>) =>
		({ ...defaultRequest(), ...fields }) as GenerateRequest;

	it('keeps a valid request as it is, a blank form included', () => {
		const mine = with_({ lyrics: 'La la', steps: 12 });
		expect(validRequest(mine, d)).toEqual(mine);
		expect(validRequest(with_({ style: '', lyrics: '' }), d)).toEqual(
			with_({ style: '', lyrics: '' })
		);
	});

	it('gives a field that isn’t valid its default, and keeps the others', () => {
		// an emptied seed field binds null: the lyrics stay
		expect(validRequest(with_({ lyrics: 'La la', lmSeed: null }), d)).toEqual(
			with_({ lyrics: 'La la' })
		);
		expect(validRequest(with_({ style: null, steps: 1000, solver: 'nope' }), d)).toEqual(d);
		const sampling = with_({ abcSampling: { ...d.abcSampling, topP: 7 }, duration: 60 });
		expect(validRequest(sampling, d)).toEqual(with_({ duration: 60 }));
		// a number field cleared (null) or stored as text
		expect(validRequest(with_({ lyrics: 'La la', duration: '60', cfgScale: null }), d)).toEqual(
			with_({ lyrics: 'La la' })
		);
	});

	it('gives a sampling parameter that isn’t valid its default, and keeps its siblings', () => {
		// cleared fields bind null: comparisons took null for 0, so null passed as a temperature
		// or a minimum of tokens and the run divided by zero
		const mine = with_({
			lyrics: 'La la',
			abcSampling: { ...d.abcSampling, topP: null, temperature: 0.5, topK: 20 },
			semanticSampling: { ...d.semanticSampling, temperature: null, minTokens: null, topK: 80 }
		});
		expect(validRequest(mine, d)).toEqual(
			with_({
				lyrics: 'La la',
				abcSampling: { ...d.abcSampling, temperature: 0.5, topK: 20 },
				semanticSampling: { ...d.semanticSampling, topK: 80 }
			})
		);
	});

	it('keeps parameters valid together, and settles those that are valid alone only', () => {
		// fewer tokens than the defaults' minimum, but a valid pair
		const pair = with_({ abcSampling: { ...d.abcSampling, minTokens: 50, maxTokens: 100 } });
		expect(validRequest(pair, d)).toEqual(pair);
		// each fits the other's default, not each other: that sampling falls back, the lyrics stay
		const crossed = with_({
			lyrics: 'La la',
			abcSampling: { ...d.abcSampling, minTokens: 6000, maxTokens: 5000 }
		});
		expect(validRequest(crossed, d)).toEqual(with_({ lyrics: 'La la' }));
	});
});

describe('validSelection', () => {
	const d = defaultSelection();

	it('keeps a known selection as it is', () => {
		const mine = { engine: 'onnx-webgpu', model: 'yue2-3b', weights: 'q4', decoder: 'map-vae' };
		expect(validSelection(mine as Selection, d)).toEqual(mine);
	});

	it('keeps the model and decoder of an engine this version no longer has', () => {
		const stale = { ...d, engine: 'gone', model: 'yue2-3b', decoder: 'map-vae' };
		expect(validSelection(stale as unknown as Selection, d)).toEqual({
			...d,
			model: 'yue2-3b',
			decoder: 'map-vae'
		});
	});

	it('gives each unknown or corrupt field its default, alone', () => {
		const odd = { engine: 'mock', model: 'gone', weights: 3, decoder: null };
		expect(validSelection(odd as unknown as Selection, d)).toEqual({ ...d, engine: 'mock' });
		const proto = { ...d, model: 'toString' };
		expect(validSelection(proto as unknown as Selection, d)).toEqual(d);
	});
});
