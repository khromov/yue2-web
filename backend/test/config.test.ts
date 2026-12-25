import { describe, expect, test } from 'bun:test';
import { allowedDecoders, allowedModels } from '../src/config';

describe('the models and decoders the server runs', () => {
	test('by default: every model in every quantization and every decoder, defaults first', () => {
		const all = {
			'ftw-4.6b': ['Q6_K', 'Q8_0'],
			'yue2-3b': ['Q6_K', 'Q8_0']
		};
		expect(allowedModels(undefined)).toEqual(all);
		expect(allowedModels('')).toEqual(all);
		expect(allowedModels('all')).toEqual(all);
		expect(allowedDecoders(undefined)).toEqual(['rs-x3-v2', 'map-vae', 'rs-x3-v1', 'rs-256']);
		expect(allowedDecoders('all')).toEqual(['rs-x3-v2', 'map-vae', 'rs-x3-v1', 'rs-256']);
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
