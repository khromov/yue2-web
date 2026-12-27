import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DECODERS, GGUF, GGUF_DECODERS, MODELS, type HFFile } from '../../../yue2/models';
import type { CachedEntry } from '../../../yue2/storage';
import { SPLITTERS } from '../../separation/catalog';
import { BLOOD_ADDRESS, RUACH, START_BLOOD, SYSTEMS, systemOf } from './blood';
import { readLicence } from './licence';
import { cardMemory, machineOf, suits } from './machine';
import { find, matches } from './search';
import {
	bestPresence,
	decoderFiles,
	presence,
	shelfFiles,
	splitterFiles,
	weightFiles
} from './shelf';

describe('finding a setting', () => {
	it('takes every word, wherever it stands, without marks or capitals', () => {
		expect(matches('takes SONG', 'Whole song: takes per press')).toBe(true);
		expect(matches('takes stem', 'Whole song: takes per press')).toBe(false);
		expect(matches('fordrojning', 'Fördröjning')).toBe(true);
		expect(matches('МОВА', 'Мова сторінки')).toBe(true);
		expect(matches('  ', 'anything')).toBe(true);
	});

	it('finds a group by its name with everything in it', () => {
		const rows = [
			{ group: 'a', text: 'Steps' },
			{ group: 'a', text: 'Solver' },
			{ group: 'b', text: 'Tidy up' }
		];
		const name = (g: string) => (g === 'a' ? 'Fine tuning' : 'Storage');
		expect([...find('tuning', rows, name)]).toEqual(rows.slice(0, 2));
		expect([...find('solver', rows, name)]).toEqual([rows[1]]);
		expect(find('zebra', rows, name).size).toBe(0);
	});
});

const nameOf = (f: HFFile) => `0123456789abcdef-${f.path}`;
const cached = (f: HFFile, more: Partial<CachedEntry> = {}): CachedEntry => ({
	name: nameOf(f),
	size: f.size,
	partial: false,
	...more
});

describe('the models on this computer', () => {
	it('tells a model from its decoder, for every engine', () => {
		expect(weightFiles('webgpu-gguf', 'ftw-4.6b', 'Q8_0')).toEqual([GGUF['ftw-4.6b'].Q8_0]);
		expect(decoderFiles('webgpu-gguf', 'map-vae')).toEqual([GGUF_DECODERS['map-vae']]);
		const weights = weightFiles('onnx-webgpu', 'yue2-3b', 'q8');
		const decoder = decoderFiles('onnx-webgpu', 'rs-x3-v1');
		expect(weights.length).toBeGreaterThan(1);
		expect(decoder.length).toBeGreaterThan(0);
		expect(weights.filter((f) => decoder.some((d) => d.path === f.path))).toEqual([]);
	});

	it('is there only when every file is whole', () => {
		const files = weightFiles('onnx-webgpu', 'yue2-3b', 'q8');
		const size = files.reduce((n, f) => n + f.size, 0);
		const all = files.map((f) => cached(f));
		expect(presence(files, [], nameOf)).toEqual({ state: 'none', have: 0, size, names: [] });
		expect(presence(files, all, nameOf)).toMatchObject({ state: 'there', have: size });
		expect(presence(files, all.slice(1), nameOf).state).toBe('partly');
		const stopped = [{ ...all[0], partial: true }, ...all.slice(1)];
		expect(presence(files, stopped, nameOf).state).toBe('partly');
		expect(presence([], [], nameOf).state).toBe('none');
	});

	it('takes either file of a splitter, and deletes both', () => {
		const { file, fileF32 } = SPLITTERS['bs-roformer-sw'];
		const sets = splitterFiles('bs-roformer-sw');
		const both = [cached(file, { size: 5, partial: true }), cached(fileF32!)];
		expect(bestPresence(sets, both, nameOf)).toEqual({
			state: 'there',
			have: fileF32!.size,
			size: fileF32!.size,
			names: [nameOf(file), nameOf(fileF32!)]
		});
		// none is there: the usual one's size
		expect(bestPresence(sets, [], nameOf)).toMatchObject({ state: 'none', size: file.size });
	});

	it('lists the files by their own names, the largest first, and knows the old ones', () => {
		const old = { name: 'fedcba9876543210-old.gguf', size: 9, partial: false };
		const { Q6_K } = GGUF['yue2-3b'];
		const list = shelfFiles([old, cached(Q6_K)], new Set([nameOf(Q6_K)]));
		expect(list.map((f) => [f.title, f.old])).toEqual([
			[Q6_K.path, false],
			['old.gguf', true]
		]);
		// what this version reads isn't known yet: nothing is called old
		expect(shelfFiles([old], null)[0].old).toBe(false);
	});
});

describe('whether a model suits this computer', () => {
	it('counts the song with the model, and doesn’t guess for files it doesn’t know', () => {
		const at = (seconds: number) => cardMemory('ftw-4.6b', 'Q6_K', seconds)!;
		expect(at(180) / 1e9).toBeCloseTo(4.6, 1);
		expect(at(360)).toBeGreaterThan(at(180));
		expect(cardMemory('yue2-3b', 'q8', 180)).toBeNull();
		for (const model of Object.keys(GGUF) as (keyof typeof GGUF)[])
			for (const weights of Object.keys(GGUF[model]))
				expect(cardMemory(model, weights, 1)).not.toBeNull();
	});

	it('says no only when the browser counted to the end', () => {
		const need = 5e9;
		expect(suits(need, machineOf(16))).toBe('fits');
		expect(suits(need, machineOf(4))).toBe('tight');
		// "8" is what older browsers say of 64 GB too
		expect(suits(need, machineOf(8))).toBe('unknown');
		expect(suits(need, machineOf(undefined))).toBe('unknown');
		expect(suits(null, machineOf(16))).toBe('unknown');
	});
});

describe('licences', () => {
	it('reads every one the studio’s models have', () => {
		for (const { license } of [...Object.values(MODELS), ...Object.values(DECODERS)])
			expect(readLicence(license)).toMatchObject({ kind: 'named', nonCommercial: true });
		const demucs = readLicence(SPLITTERS.htdemucs.license);
		expect(demucs.kind).toBe('unclear');
		expect(demucs.quotes).toHaveLength(2);
		for (const quote of demucs.quotes) expect(SPLITTERS.htdemucs.license).toContain(quote);
		expect(readLicence(SPLITTERS['bs-roformer-sw'].license).kind).toBe('none');
		expect(readLicence('MIT')).toMatchObject({ kind: 'named', nonCommercial: false });
	});
});

describe('the Blood engine', () => {
	// a checkout on Windows may have its line endings
	const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

	it('keeps the attribution its licence asks for, word for word', () => {
		const terms = read('blood/LICENSE-ADDITIONAL-TERMS.md');
		expect(terms).toContain(`${RUACH.text} · ${RUACH.link} · ${RUACH.licence}`);
	});

	it('starts with the settings the server has', () => {
		const config = read('backend/src/config.ts');
		expect(config).toContain(`'PORT', ${new URL(BLOOD_ADDRESS).port}`);
		for (const system of SYSTEMS) {
			const names = [...START_BLOOD[system][1].matchAll(/([A-Z_]+)=/g)].map(([, name]) => name);
			expect(names).toEqual(['LOCAL', 'PREFETCH', 'SERVE_SITE', 'ENGINE']);
			for (const name of names)
				expect(config).toMatch(new RegExp(`flag\\('${name}'|env\\.${name}\\b`));
		}
	});

	it('builds the engine where the server looks for it', () => {
		const config = read('backend/src/config.ts');
		expect(config).toContain("'../../blood/out', BLOOD_PROGRAM");
		const program =
			/BLOOD_PROGRAM =\s*process\.platform === 'darwin' \? '(.+?)' : process\.platform === 'win32' \? '(.+?)' : '(.+?)';/;
		const [, mac, windows, linux] = program.exec(config) ?? [];
		for (const [system, name] of Object.entries({ mac, windows, linux }))
			expect(START_BLOOD[system as keyof typeof START_BLOOD][0]).toMatch(
				new RegExp(` -o out/${name}[;)]`)
			);
	});

	it('builds it as its own instructions say', () => {
		const readme = read('blood/README.md');
		for (const system of SYSTEMS)
			for (const step of START_BLOOD[system][0].match(
				/(bun kernels|bun blood|git |(?<!bun )blood )[^;&)]+[^;&) ]/g
			) ?? [])
				expect(readme).toContain(`\n${step}\n`);
	});

	it('knows the computer the page is open on', () => {
		const agent = (system: string) => `Mozilla/5.0 (${system}) AppleWebKit/537.36 Chrome/145.0.0.0`;
		expect(systemOf(agent('Windows NT 10.0; Win64; x64'))).toBe('windows');
		expect(systemOf(agent('X11; Linux x86_64'))).toBe('linux');
		expect(systemOf(agent('Macintosh; Intel Mac OS X 10_15_7'))).toBe('mac');
		expect(systemOf('')).toBe('mac');
	});
});
