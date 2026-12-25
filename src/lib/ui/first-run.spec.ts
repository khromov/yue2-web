import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENGINES } from '../engines';
import { SPLITTERS } from '../studio/separation/catalog';
import type { BackendId, ModelFamily } from '../yue2/backend';
import { TOKENIZER, hfUrl, setModelBaseOverride } from '../yue2/models';
import type { Selection } from '../yue2/pipeline';
import { cacheKey } from '../yue2/storage';
import { currentCacheNames, needsDownload, runFiles } from './first-run';

// The model mirror is read from and saved to localStorage, which Node lacks
beforeEach(() =>
	vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
);
afterEach(() => vi.unstubAllGlobals());

/** Every selection the engines offer. */
function selections(): Selection[] {
	const out: Selection[] = [];
	for (const [engine, d] of Object.entries(ENGINES) as [BackendId, (typeof ENGINES)[BackendId]][])
		for (const [model, options] of Object.entries(d.models) as [ModelFamily, typeof d.decoders][])
			for (const w of options ?? [])
				for (const dec of d.decoders) out.push({ engine, model, weights: w.id, decoder: dec.id });
	return out;
}

const gguf: Selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v2'
};

describe('runFiles', () => {
	it('lists what each selection downloads: the sizes the model picker shows', () => {
		const all = selections();
		expect(all.length).toBeGreaterThan(8);
		for (const s of all) {
			const d = ENGINES[s.engine];
			const weights = d.models[s.model]!.find((w) => w.id === s.weights)!;
			const decoder = d.decoders.find((x) => x.id === s.decoder)!;
			const files = runFiles(s);
			expect(files[0]).toBe(TOKENIZER);
			const engineFiles = files.slice(1);
			const bytes = engineFiles.reduce((a, f) => a + f.size, 0);
			expect(bytes, JSON.stringify(s)).toBe(weights.bytes + decoder.bytes);
			// one URL per file
			const urls = engineFiles.map(hfUrl);
			expect(new Set(urls).size).toBe(urls.length);
		}
	});

	it('the stand-in engine downloads the tokenizer only', () => {
		const mock = selections().filter((s) => s.engine === 'mock');
		expect(mock.length).toBeGreaterThan(0);
		for (const s of mock) expect(runFiles(s)).toEqual([TOKENIZER]);
	});
});

describe('currentCacheNames', () => {
	afterEach(() => setModelBaseOverride(null));

	it('has the files of every selection, a mirror or not, and none of an earlier version', async () => {
		const names = await currentCacheNames();
		for (const s of selections())
			for (const f of runFiles(s)) expect(names.has(await cacheKey(hfUrl(f))), f.path).toBe(true);
		// the 4.6B's v1, by the same file name as v2
		const v1 =
			'https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B/resolve/32da3a2bec7c6316cdbc43b62129171420be7c43/YuE2-RS-FTW-4.6B-Q6_K.gguf';
		expect(names.has(await cacheKey(v1))).toBe(false);
		setModelBaseOverride('http://localhost:8090');
		expect(await currentCacheNames()).toEqual(names);
	});

	it('has the studio’s splitters: they are nobody’s leftovers', async () => {
		const names = await currentCacheNames();
		for (const { file, fileF32 } of Object.values(SPLITTERS))
			for (const f of [file, fileF32 ?? file]) expect(names).toContain(await cacheKey(hfUrl(f)));
	});
});

describe('needsDownload', () => {
	afterEach(() => setModelBaseOverride(null));

	const asked: string[] = [];
	const cachedExcept =
		(...missing: string[]) =>
		async (url: string) => {
			asked.push(url);
			return !missing.some((m) => url.endsWith(m));
		};

	it('is false once every file is cached', async () => {
		expect(await needsDownload(gguf, cachedExcept())).toBe(false);
	});

	it('is true while a file is missing or partial, the tokenizer too', async () => {
		expect(await needsDownload(gguf, cachedExcept('YuE2-VAE-RS-x3_v2-F32.gguf'))).toBe(true);
		expect(await needsDownload(gguf, cachedExcept('qwen.tiktoken'))).toBe(true);
	});

	it('asks the cache about each file with its size', async () => {
		const seen: [string, number][] = [];
		await needsDownload(gguf, async (url, size) => {
			seen.push([url, size]);
			return true;
		});
		expect(seen).toEqual(runFiles(gguf).map((f) => [hfUrl(f), f.size]));
	});

	it('does not count a model mirror’s files: they are never cached', async () => {
		setModelBaseOverride('http://localhost:8090');
		asked.length = 0;
		expect(await needsDownload(gguf, cachedExcept('.gguf', '.tiktoken'))).toBe(false);
		expect(asked).toEqual([]);
	});

	it('is unknown when the browser has no file storage', async () => {
		const failing = async () => {
			throw new Error('This browser offers no private file storage here');
		};
		expect(await needsDownload(gguf, failing)).toBeNull();
	});
});
