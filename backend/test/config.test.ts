import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { allowedDecoders, allowedModels, engineId } from '../src/config';

describe('the models and decoders the server runs', () => {
	test('by default: every model in every quantization and every decoder, defaults first', () => {
		const all = {
			'ftw-4.6b': ['Q6_K', 'Q8_0'],
			'yue2-3b': ['Q6_K', 'Q8_0']
		};
		expect(allowedModels(undefined)).toEqual(all);
		expect(allowedModels('')).toEqual(all);
		expect(allowedModels('all')).toEqual(all);
		expect(allowedDecoders(undefined)).toEqual(['rs-x3-v2', 'map-vae', 'rs-x3-v1']);
		expect(allowedDecoders('all')).toEqual(['rs-x3-v2', 'map-vae', 'rs-x3-v1']);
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

describe('the engine', () => {
	test('is the app’s own unless Blood is asked for; anything else stops the start', () => {
		expect([engineId(undefined), engineId(''), engineId('blood')]).toEqual([
			'webgpu',
			'webgpu',
			'blood'
		]);
		expect(() => engineId('cuda')).toThrow(/webgpu or blood, not “cuda”/);
	});
});

describe('a server with LOCAL=1', () => {
	/** The settings a process with these variables has. */
	function settings(env: Record<string, string>) {
		const code = `import { config as c } from ${JSON.stringify(join(import.meta.dir, '../src/config.ts'))};
			console.log(JSON.stringify([c.local, c.host, c.corsOrigins, c.maxBodyBytes]))`;
		const p = Bun.spawnSync({ cmd: [process.execPath, '-e', code], env: { PATH: '', ...env } });
		return JSON.parse(p.stdout.toString()) as unknown;
	}

	test('keeps to this machine; a public one is as it was', () => {
		expect(settings({})).toEqual([false, '0.0.0.0', ['*'], 1 << 20]);
		expect(settings({ LOCAL: '1' })).toEqual([true, '127.0.0.1', ['local'], 1 << 20]);
		expect(settings({ LOCAL: '1', HOST: '0.0.0.0', MAX_BODY_MB: '8' })).toEqual([
			true,
			'0.0.0.0',
			['local'],
			8 << 20
		]);
	});
});
