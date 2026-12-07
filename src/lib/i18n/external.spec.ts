// Everything other modules write in English for the UI must be in the external catalog, or a
// Swedish or Ukrainian visitor sees it in English. When one of these fails, a text was added or
// reworded: add it to EXTERNAL_TEXTS and translate it in sv.ts and uk.ts.

import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { ENGINES } from '../engines';
import { MODELS } from '../yue2/models';
import { PRESETS, defaultRequest, validateRequest, type GenerateRequest } from '../yue2/request';
import { SOLVERS } from '../yue2/solver';
import { EXTERNAL_TEXTS } from './external';
import { external, setLocale } from './i18n.svelte';

const known = new Set<string>(EXTERNAL_TEXTS);
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the external catalog covers', () => {
	it('model descriptions, presets and solvers', () => {
		const texts = [
			...Object.values(MODELS).map((m) => m.description),
			...PRESETS.map((p) => p.label),
			...SOLVERS.flatMap((s) => [s.label, s.note])
		];
		expect(texts.filter((t) => !known.has(t))).toEqual([]);
	});

	it('the engines’ descriptions and notes', () => {
		const texts: string[] = [];
		for (const e of Object.values(ENGINES)) {
			texts.push(e.description);
			for (const options of Object.values(e.models))
				for (const o of options ?? []) texts.push(o.note ?? '');
			for (const d of e.decoders) texts.push(d.note ?? '');
		}
		expect(texts.filter((t) => t && !known.has(t))).toEqual([]);
	});

	it('every request validation message', () => {
		const d = defaultRequest();
		const bad: Partial<GenerateRequest>[] = [
			{ style: 1 as unknown as string },
			{ style: '', lyrics: '' },
			{ cot: 'x' as GenerateRequest['cot'] },
			{ solver: 'x' as GenerateRequest['solver'] },
			{ duration: 0 },
			{ steps: 0 },
			{ cfgScale: 0 },
			{ cfgLyrics: 11 },
			{ lmSeed: 1.5 },
			{ fast: 'x' as unknown as boolean },
			{ planRetries: 9 },
			{ semanticTokens: [-1] },
			{ abcSampling: { ...d.abcSampling, temperature: 9 } },
			{ semanticSampling: { ...d.semanticSampling, temperature: 9 } }
		];
		const messages = bad.map((b) => validateRequest({ ...d, ...b }));
		expect(messages.every((m) => m !== null)).toBe(true);
		expect(messages.filter((m) => !known.has(m!))).toEqual([]);
		// and no message the cases above miss
		const written = [...source('../yue2/request.ts').matchAll(/return '([^']+)'/g)].map(
			(m) => m[1]
		);
		expect(written.filter((t) => !known.has(t))).toEqual([]);
	});

	it('the WebGPU check', () => {
		const reasons = [...source('../yue2/client.ts').matchAll(/reason:\s*'([^']+)'/g)].map(
			(m) => m[1]
		);
		expect(reasons.length).toBeGreaterThan(0);
		expect(reasons.filter((t) => !known.has(t))).toEqual([]);
	});

	it('the pipeline’s stage lines', () => {
		const labels = [...source('../yue2/pipeline.ts').matchAll(/label: '([^']+)'/g)]
			.map((m) => m[1])
			.filter((l) => l !== 'qwen.tiktoken'); // a file name
		expect(labels.length).toBeGreaterThan(0);
		expect(labels.filter((t) => !known.has(t))).toEqual([]);
	});
});

describe('external()', () => {
	afterAll(() => setLocale('auto'));

	it('translates catalog text and the stage lines that carry a number', () => {
		setLocale('sv');
		expect(external('Painting the sound')).toBe('Målar ljudet');
		expect(external('Writing the score again (try 2)')).toBe('Skriver noterna igen (försök 2)');
		expect(external('Writing the music tokens (1 stream)')).toBe('Skriver musiktokens (1 ström)');
		setLocale('uk');
		expect(external('Writing the music tokens (3 streams)')).toBe(
			'Пишемо музичні токени (3 потоки)'
		);
		expect(external('Downloading YuE2-3B-Q6_K.gguf')).toBe('Завантажуємо YuE2-3B-Q6_K.gguf');
	});

	it('leaves anything else, and all English, as written', () => {
		setLocale('uk');
		expect(external('GPU device lost: out of memory')).toBe('GPU device lost: out of memory');
		setLocale('en');
		expect(external('Painting the sound')).toBe('Painting the sound');
	});
});
