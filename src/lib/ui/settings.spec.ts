import { describe, expect, it } from 'vitest';
import { defaultRequest } from '../yue2/request';
import { sameSettings } from './settings';

describe('sameSettings', () => {
	const defaults = () => ({
		mode: 'simple',
		selection: { engine: 'webgpu-gguf', model: 'ftw-4.6b', weights: 'Q6_K', decoder: 'rs-x3-v1' },
		request: { ...defaultRequest(), semanticTokens: undefined },
		keepSeeds: false
	});

	it('finds the defaults the same, as built again or read back from storage', () => {
		expect(sameSettings(defaults(), defaults())).toBe(true);
		expect(sameSettings(JSON.parse(JSON.stringify(defaults())), defaults())).toBe(true);
	});

	it('ignores key order, at every depth, and fields that are not stored', () => {
		const d = defaults();
		const reordered = {
			keepSeeds: d.keepSeeds,
			request: Object.fromEntries(Object.entries(d.request).reverse()),
			selection: { decoder: 'rs-x3-v1', weights: 'Q6_K', model: 'ftw-4.6b', engine: 'webgpu-gguf' },
			mode: d.mode
		};
		expect(sameSettings(reordered, defaults())).toBe(true);
		expect(sameSettings({ ...defaults(), extra: undefined }, defaults())).toBe(true);
	});

	it('tells any change apart', () => {
		const d = defaults();
		expect(sameSettings({ ...d, mode: 'pro' }, defaults())).toBe(false);
		expect(sameSettings({ ...d, keepSeeds: true }, defaults())).toBe(false);
		expect(sameSettings({ ...d, request: { ...d.request, lyrics: 'La la' } }, defaults())).toBe(
			false
		);
		expect(sameSettings({ ...d, request: { ...d.request, fast: false } }, defaults())).toBe(false);
		expect(
			sameSettings(
				{
					...d,
					request: { ...d.request, abcSampling: { ...d.request.abcSampling, topK: 1 } }
				},
				defaults()
			)
		).toBe(false);
		expect(
			sameSettings({ ...d, selection: { ...d.selection, model: 'yue2-3b' } }, defaults())
		).toBe(false);
		// a stored field the defaults lack (an older version's) is a difference
		expect(sameSettings({ ...d, old: 1 }, defaults())).toBe(false);
		// arrays keep their order
		expect(sameSettings({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
	});
});
