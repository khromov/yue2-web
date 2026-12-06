// Validation of the webgpu-gguf engine against yue2.cpp, in Chrome with WebGPU.
//
// Needs the local model mirror (GGUFs + reference dumps from make-reference.mjs) served on
// WEBGPU_GGUF_MODELS (default http://localhost:8090): skipped when it is not reachable.
//
//   npx http-server ~/yue2-models --cors -p 8090 &
//   npx playwright test tools/webgpu-gguf/webgpu-gguf.e2e.ts
//   WEBGPU_GGUF_MODEL=ftw-4.6b npx playwright test tools/webgpu-gguf/webgpu-gguf.e2e.ts

import { expect, test, type Page } from '@playwright/test';

const MODELS = process.env.WEBGPU_GGUF_MODELS ?? 'http://localhost:8090';
const MODEL = process.env.WEBGPU_GGUF_MODEL ?? 'yue2-3b';
const QUANT = process.env.WEBGPU_GGUF_QUANT ?? 'Q6_K';

test.use({
	// playwright.config.ts serves the built app with `npm run preview` on 4173
	baseURL: process.env.WEBGPU_GGUF_APP ?? 'http://localhost:4173',
	channel: 'chrome',
	launchOptions: { args: ['--enable-unsafe-webgpu'] }
});
test.setTimeout(30 * 60_000);

interface M {
	cos: number;
	maxAbs: number;
	relRms: number;
	argmax?: [number, number];
}

async function mirrorUp() {
	try {
		const r = await fetch(`${MODELS}/_webgpu-gguf-ref/manifest.json`);
		return r.ok;
	} catch {
		return false;
	}
}

async function run(page: Page, runs: string) {
	const q = new URLSearchParams({ models: MODELS, run: runs, model: MODEL, quant: QUANT });
	await page.goto(`/dev/webgpu-gguf?${q}`);
	await page.waitForFunction(
		() => (window as unknown as { __wg?: { done: boolean } }).__wg?.done,
		null,
		{
			timeout: 25 * 60_000,
			polling: 1000
		}
	);
	const res = await page.evaluate(
		() =>
			(
				window as unknown as {
					__wg: { results: Record<string, Record<string, M>>; error?: string };
				}
			).__wg
	);
	expect(res.error ?? null).toBeNull();
	return res.results;
}

test('weight formats, split weights, LM, NAR and both decoders match the references', async ({
	page
}) => {
	test.skip(!(await mirrorUp()), `no model mirror at ${MODELS}`);
	const r = await run(page, 'formats,lm,nar,rs');
	for (const [k, m] of Object.entries(r.formats)) expect(m.relRms, k).toBeLessThan(1e-5);
	for (const [k, m] of Object.entries(r.lm)) {
		if (k.startsWith('kv ') || k.startsWith('window')) expect(m.maxAbs, k).toBe(0);
		else {
			expect(m.cos, k).toBeGreaterThan(0.9999);
			expect(m.argmax![0], k).toBe(m.argmax![1]);
		}
	}
	for (const [k, m] of Object.entries(r.nar)) expect(m.cos, k).toBeGreaterThan(0.9999);
	for (const d of ['rs-map-vae', 'rs-rs-x3-v1'])
		for (const [k, m] of Object.entries(r[d])) expect(m.maxAbs, k).toBeLessThan(1e-4);
});
