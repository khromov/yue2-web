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
import { en } from './en';
import { external, setLocale, translate } from './i18n.svelte';
import type { MessageKey } from './messages';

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

	// Pro mode's run panel shows the pipeline's line under a stage only when it differs from the
	// stage's name (a retry, a replay): each stage's plain line must be its English name, word for
	// word, or it repeats the name in other words
	it('each stage’s name, as the pipeline’s plain line for it', () => {
		const lines = [
			...source('../yue2/pipeline.ts').matchAll(
				/type: 'stage',\s*stage: '([\w-]+)',\s*label:([^}]+)\}/g
			)
		];
		const stages = Object.keys(en)
			.filter((k) => k.startsWith('stage.'))
			.map((k) => k.slice('stage.'.length));
		expect(stages.length).toBeGreaterThanOrEqual(9);
		const unnamed = stages.filter((stage) => {
			const name = translate('en', `stage.${stage}` as MessageKey);
			return !lines.some((m) => m[1] === stage && m[2].includes(`'${name}'`));
		});
		expect(unnamed).toEqual([]);
	});

	it('the engine worker’s and its client’s errors', () => {
		const client = [
			...source('../yue2/client.ts').matchAll(/new Error\(\s*(?:[\w.]+\s*\|\|\s*)?'([^']+)'\s*\)/g)
		].map((m) => m[1]);
		expect(client.length).toBeGreaterThanOrEqual(4);
		expect(client.filter((t) => !known.has(t))).toEqual([]);
		const worker = source('../yue2/worker.ts');
		const fallbacks = [...worker.matchAll(/message = '([^']+)'/g)].map((m) => m[1]);
		expect(fallbacks.length).toBeGreaterThan(0);
		expect(fallbacks.filter((t) => !known.has(t))).toEqual([]);
		// a suffix the worker adds to an engine's error: external() translates it on its own
		const suffixes = [...worker.matchAll(/message \+= '([^']+)'/g)].map((m) => m[1]);
		expect(suffixes).toEqual([` ${translate('en', 'error.deviceLost')}`]);
		const thrown = [...worker.matchAll(/new Error\(`([^`]+)`\)/g)].map((m) => fill(m[1]));
		expect(untranslated(thrown)).toEqual([]);
	});

	it('the engines’ progress lines', () => {
		// webgpu-gguf: `Downloading ${name}`, `Uploading the music tower (${path})`…
		const gguf = [
			...source('../engines/webgpu-gguf/engine.ts').matchAll(
				/(?:label:\s*|this\.loader\([^,]+,\s*|const label = )`([^`]+)`/g
			)
		].map((m) => fill(m[1]));
		expect(gguf.length).toBeGreaterThanOrEqual(4);
		// ONNX: `${what}: ${g.name}` and `${what}: uploading ${g.name}`, for each part it loads
		const onnx = source('../engines/onnx/engine.ts');
		const parts = [...onnx.matchAll(/this\.loadGraphs\(([\s\S]*?)\)\s*;/g)]
			.map((m) => /'([A-Z][^']*)'/.exec(m[1])?.[1])
			.filter((p): p is string => !!p);
		expect(parts.length).toBeGreaterThanOrEqual(3);
		const templates = [...onnx.matchAll(/label:\s*`([^`]+)`/g)].map((m) => m[1]);
		expect(templates.length).toBeGreaterThanOrEqual(2);
		const graphs = parts.flatMap((part) =>
			templates.map((tpl) => fill(tpl.replace('${what}', part)))
		);
		expect(untranslated([...gguf, ...graphs])).toEqual([]);
		// the mock engine's lines are file names
		const mock = [...source('../engines/mock/engine.ts').matchAll(/this\.load\('([^']+)'/g)];
		expect(mock.every((m) => !/\s/.test(m[1]))).toBe(true);
	});
});

/** A template literal's text with sample values for its ${…} parts. */
function fill(template: string): string {
	return template.replace(/\$\{[^}]*\}/g, 'model.gguf');
}

/** The lines external() leaves in English in Swedish or Ukrainian. */
function untranslated(lines: string[]): string[] {
	const out: string[] = [];
	for (const locale of ['sv', 'uk'] as const) {
		setLocale(locale);
		for (const line of lines) if (external(line) === line) out.push(`${locale}: ${line}`);
	}
	setLocale('auto');
	return out;
}

describe('external()', () => {
	afterAll(() => setLocale('auto'));

	it('translates catalog text and the stage lines that carry a number', () => {
		setLocale('sv');
		expect(external('Painting the sound')).toBe('Målar ljudet');
		expect(external('Writing the score again (try 2)')).toBe('Skriver noterna igen (försök 2)');
		setLocale('uk');
		expect(external('Writing the score again (try 3)')).toBe('Пишемо партитуру знову (спроба 3)');
		expect(external('Reading the musical tokens')).toBe('Читаємо музичні токени');
		expect(external('Downloading YuE2-3B-Q6_K.gguf')).toBe('Завантажуємо YuE2-3B-Q6_K.gguf');
	});

	it('translates the engines’ load lines, keeping file and graph names', () => {
		setLocale('sv');
		expect(external('Uploading the sound tower (YuE2-3B-Q6_K.gguf)')).toBe(
			'Laddar upp ljudtornet till GPU:n (YuE2-3B-Q6_K.gguf)'
		);
		expect(external('Decoder: uploading vae_tail')).toBe(
			'Avkodaren: laddar upp vae_tail till GPU:n'
		);
		setLocale('uk');
		expect(external('Uploading the decoder (YuE2-Vae-F32.gguf)')).toBe(
			'Передаємо декодер на GPU (YuE2-Vae-F32.gguf)'
		);
		expect(external('Music tower: lm_ar_kv')).toBe('Музична вежа: lm_ar_kv');
		expect(external('Unknown engine “x”.')).toBe('Невідомий рушій «x».');
	});

	it('translates the worker’s lost-device suffix, and the error before it when it can', () => {
		setLocale('sv');
		const lost = ' The GPU device was lost; the engine restarts on the next run.';
		expect(external(`Unknown error.${lost}`)).toBe(
			'Okänt fel. Kontakten med GPU:n förlorades; motorn startas om vid nästa körning.'
		);
		expect(external(`mapAsync failed${lost}`)).toBe(
			'mapAsync failed Kontakten med GPU:n förlorades; motorn startas om vid nästa körning.'
		);
	});

	it('leaves anything else, and all English, as written', () => {
		setLocale('uk');
		expect(external('GPU device lost: out of memory')).toBe('GPU device lost: out of memory');
		setLocale('en');
		expect(external('Painting the sound')).toBe('Painting the sound');
	});
});
