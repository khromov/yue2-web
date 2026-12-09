import { describe, expect, test } from 'bun:test';
import { allowedDecoders, allowedModels, backendToken, siteUrl } from '../src/config';

describe('the models and decoders the server runs', () => {
	test('by default: every model in every quantization and both decoders, defaults first', () => {
		const all = {
			'ftw-4.6b': ['Q6_K', 'Q8_0'],
			'yue2-3b': ['Q6_K', 'Q8_0']
		};
		expect(allowedModels(undefined)).toEqual(all);
		expect(allowedModels('')).toEqual(all);
		expect(allowedModels('all')).toEqual(all);
		expect(allowedDecoders(undefined)).toEqual(['rs-x3-v1', 'map-vae']);
		expect(allowedDecoders('all')).toEqual(['rs-x3-v1', 'map-vae']);
	});

	test('a list narrows it, in its own order, each once', () => {
		expect(allowedModels('ftw-4.6b:Q8_0, ftw-4.6b:Q6_K, ftw-4.6b:Q8_0')).toEqual({
			'ftw-4.6b': ['Q8_0', 'Q6_K']
		});
		expect(allowedDecoders('map-vae,map-vae')).toEqual(['map-vae']);
	});

	test('an unknown name stops the start, naming the known ones', () => {
		expect(() => allowedModels('ftw-4.6b:Q4_0')).toThrow(
			/unknown “ftw-4.6b:Q4_0” \(known: .*yue2-3b:Q8_0/
		);
		expect(() => allowedDecoders('vae')).toThrow(/unknown “vae”/);
	});
});

describe('the site it connects to', () => {
	test('the dev server by default, without a trailing slash', () => {
		expect(siteUrl(undefined)).toBe('http://localhost:5173');
		expect(siteUrl('https://kernel.band/')).toBe('https://kernel.band');
	});

	test('https, unless the site is on this machine', () => {
		expect(siteUrl('http://127.0.0.1:4173')).toBe('http://127.0.0.1:4173');
		expect(() => siteUrl('http://kernel.band')).toThrow(/https/);
		expect(() => siteUrl('kernel.band')).toThrow(/address/);
	});

	test('a key: "local" for a site on this machine, else one must be set', () => {
		expect(backendToken(undefined, 'http://localhost:5173')).toBe('local');
		expect(backendToken(' s3cret ', 'https://kernel.band')).toBe('s3cret');
		expect(() => backendToken('', 'https://kernel.band')).toThrow(/BACKEND_TOKEN/);
	});
});
