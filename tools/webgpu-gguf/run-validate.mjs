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
//
// Bit-identity of a change that must not move a bit (validate.ts captureOutputs: prefill and
// decode logits of both LM-head windows, NAR velocities, both decoders, sampler draws). Capture
// on the old commit, compare on the new one; every value must be bit-equal (exit code 1 if not):
//   git checkout <old> && node tools/webgpu-gguf/run-validate.mjs --run outputs --save-outputs base/
//   git checkout <new> && node tools/webgpu-gguf/run-validate.mjs --run outputs --compare-outputs base/
// The other kernel variants the same way, each against its own capture: --flash f32,
// --flash f16x32, --wgmem 24576 (small tiles); --decoders none skips the decoders, --vaeCore N
// forces the decoder's tile core, --bindingLimit BYTES behaves like a GPU whose buffers are that
// small (e.g. 134217728, the WebGPU default), --sections ar,nar,vae runs only some parts, --quant Q8_0 takes
// the Q8_0 weights (on the Q6_K reference's inputs), --replayCheck 1 checks every replayed decode
// step against an immediate run of it (--replay 0: no recording). --fast 0 runs the exact kernels
// (fast mode is on by default): a capture of the engine before fast mode compares equal to it.
// --paced 1 runs paced mode (phones' default): its capture must compare equal to an unpaced one.
// End to end through the main UI:
// tools/webgpu-gguf/ui-song.mjs.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
	'wgmem',
	'vaeCore',
	'bindingLimit',
	'sections',
	'replay',
	'replayCheck',
	'fast',
	'paced'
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

// --run outputs: --save-outputs DIR writes each output (<name>.f32 / .i32) as the baseline;
// --compare-outputs DIR checks them against a saved baseline with exact equality.
function compareOutputs(outputs) {
	const summary = {};
	for (const [k, s] of Object.entries(outputs)) {
		const [type, b64] = [s.slice(0, 3), s.slice(4)];
		const bytes = Buffer.from(b64, 'base64');
		const a =
			type === 'i32'
				? new Int32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
				: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
		if (args['save-outputs']) {
			mkdirSync(args['save-outputs'], { recursive: true });
			writeFileSync(join(args['save-outputs'], `${k}.${type}`), bytes);
			summary[k] = { n: a.length, saved: true };
		} else if (args['compare-outputs']) {
			const f = join(args['compare-outputs'], `${k}.${type}`);
			if (!existsSync(f)) {
				summary[k] = { n: a.length, missing: true };
				continue;
			}
			const rb = readFileSync(f);
			const r =
				type === 'i32'
					? new Int32Array(rb.buffer, rb.byteOffset, rb.byteLength / 4)
					: new Float32Array(rb.buffer, rb.byteOffset, rb.byteLength / 4);
			let diff = 0;
			let maxAbs = 0;
			let first = -1;
			const n = Math.min(a.length, r.length);
			for (let i = 0; i < n; i++) {
				// bit equality (NaN == NaN with the same payload, -0 != +0)
				if (bytes.readUInt32LE(4 * i) !== rb.readUInt32LE(4 * i)) {
					diff++;
					if (first < 0) first = i;
					const d = Math.abs(a[i] - r[i]);
					if (!(d <= maxAbs)) maxAbs = d;
				}
			}
			summary[k] = { n: a.length, refN: r.length, differing: diff, maxAbs, first };
			if (diff || a.length !== r.length) code = 1;
		} else summary[k] = { n: a.length };
	}
	return summary;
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
	// raw outputs (run=outputs) come over one at a time: together they are tens of MB
	const keys = await page.evaluate(() => Object.keys(window.__wg.results?.outputs ?? {}));
	const outputs = {};
	for (const k of keys)
		outputs[k] = await page.evaluate((key) => window.__wg.results.outputs[key], k);
	const res = await page.evaluate(() => ({
		results: { ...window.__wg.results, outputs: undefined },
		error: window.__wg.error
	}));
	if (keys.length) res.results.outputs = compareOutputs(outputs);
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
