#!/usr/bin/env node
// Opens the webgpu-gguf dev page in Chrome (Playwright) against a local model mirror and prints
// the results as JSON. Needs: the dev server (npm run dev -- --port 5199) or the --url of one,
// and the model mirror on port 8090 (npx http-server ~/yue2-models --cors -p 8090).
//
//   node tools/webgpu-gguf/run-validate.mjs --run lm,nar,vae,rs --model yue2-3b --quant Q6_K
//   node tools/webgpu-gguf/run-validate.mjs --run bench-ar,bench-nar,bench-vae --out bench.json
//   [--headed] [--url http://localhost:5199] [--models http://localhost:8090] [--timeout 3600]

import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
	const a = process.argv[i];
	if (!a.startsWith('--')) continue;
	const next = process.argv[i + 1];
	if (next === undefined || next.startsWith('--')) args[a.slice(2)] = true;
	else args[a.slice(2)] = process.argv[++i];
}
const url = args.url ?? 'http://localhost:5199';
const models = args.models ?? 'http://localhost:8090';
const q = new URLSearchParams({ models });
for (const k of ['run', 'model', 'quant', 'decoders', 'narT', 'prefix', 'vaeSec', 'ref']) if (args[k]) q.set(k, args[k]);
const timeout = Number(args.timeout ?? 3600) * 1000;

const browser = await chromium.launch({
	channel: 'chrome',
	headless: !args.headed,
	args: ['--enable-unsafe-webgpu', '--enable-features=WebGPUDeveloperFeatures']
});
let code = 0;
try {
	const page = await browser.newPage();
	page.on('console', (m) => console.log(`[page] ${m.text()}`));
	page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
	await page.goto(`${url}/dev/webgpu-gguf?${q}`);
	await page.waitForFunction(() => window.__wg?.done, null, { timeout, polling: 1000 });
	const res = await page.evaluate(() => ({ results: window.__wg.results, error: window.__wg.error }));
	if (args.out) writeFileSync(args.out, JSON.stringify(res, null, 1));
	console.log(JSON.stringify(res, null, 1));
	if (res.error) code = 1;
} finally {
	await browser.close();
}
process.exit(code);
