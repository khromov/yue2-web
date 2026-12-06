#!/usr/bin/env node
// Opens the webgpu-gguf dev page in Chrome (Playwright) against a local model mirror and prints
// the results as JSON. Needs: the dev server (npm run dev -- --port 5199) or the --url of one,
// and the model mirror on port 8090 (npx http-server ~/yue2-models --cors -p 8090).
//
//   node tools/webgpu-gguf/run-validate.mjs --run lm,nar,vae,rs --model yue2-3b --quant Q6_K
//   node tools/webgpu-gguf/run-validate.mjs --run bench-ar,bench-nar,bench-vae --out bench.json
//   [--headed] [--url http://localhost:5199] [--models http://localhost:8090] [--timeout 3600]
//   [--quiet-gpu [50]] [--out results.json]
//   node tools/webgpu-gguf/run-validate.mjs --run song --model yue2-3b --quant Q6_K --decoders map-vae \
//        --duration 10 --preset ruach --lmSeed 42 --seed 42 --wav song.wav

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
for (const k of [
	'run',
	'model',
	'quant',
	'decoders',
	'narT',
	'prefix',
	'vaeSec',
	'ref',
	'tiles',
	'preset',
	'duration',
	'lmSeed',
	'seed',
	'steps',
	'cot',
	'flash',
	'subgroups',
	'wgmem'
])
	if (args[k]) q.set(k, args[k]);
const timeout = Number(args.timeout ?? 3600) * 1000;

// --quiet-gpu [pct]: wait (up to 20 min) until the GPU's "Device Utilization %" (ioreg) stays
// under pct (default 50) for 5 s, so benchmarks do not overlap another job's GPU work.
if (args['quiet-gpu']) {
	const { execFileSync } = await import('node:child_process');
	const limit = args['quiet-gpu'] === true ? 50 : Number(args['quiet-gpu']);
	const util = () => {
		const o = execFileSync('ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']).toString();
		const m = /"Device Utilization %"=(\d+)/.exec(o);
		return m ? Number(m[1]) : 0;
	};
	const t0 = Date.now();
	let calm = 0;
	while (calm < 5 && Date.now() - t0 < 20 * 60e3) {
		calm = util() < limit ? calm + 1 : 0;
		await new Promise((r) => setTimeout(r, 1000));
	}
	console.log(
		`GPU quiet check: ${calm >= 5 ? 'quiet' : 'still busy, running anyway'} after ${((Date.now() - t0) / 1000).toFixed(0)} s`
	);
}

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
	const res = await page.evaluate(() => ({
		results: window.__wg.results,
		error: window.__wg.error
	}));
	if (res.results?.songWav) {
		if (args.wav) writeFileSync(args.wav, Buffer.from(res.results.songWav, 'base64'));
		delete res.results.songWav;
	}
	if (args.out) writeFileSync(args.out, JSON.stringify(res, null, 1));
	console.log(JSON.stringify(res, null, 1));
	if (res.error) code = 1;
} finally {
	await browser.close();
}
process.exit(code);
