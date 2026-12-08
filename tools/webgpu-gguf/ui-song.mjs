#!/usr/bin/env node
// One short song through the main UI with the webgpu-gguf engine, for an end-to-end identity
// check: Pro mode, the default preset (Ruach Studio), kept seeds, YuE2-3B, the m-a-p decoder.
// Prints (and with --out writes) the score text, every music token and the SHA-256 of the WAV
// bytes; two builds that compute the same bits print the same JSON. A correctness check only.
//
//   npx http-server ~/yue2-models --cors -p 8090 -s -c-1 &
//   npm run dev -- --port 5199 &
//   node tools/webgpu-gguf/ui-song.mjs --out before.json   # on the old commit
//   node tools/webgpu-gguf/ui-song.mjs --out after.json    # on the new one, then diff the two
//   [--url http://localhost:5199] [--models http://localhost:8090] [--quant Q6_K]
//   [--decoder map-vae] [--duration 10] [--lmSeed 42] [--seed 42] [--headed]
//   [--fast 0|1]: set the Pro settings' fast-mode switch (left as it is when omitted; a build
//   before fast mode has no switch: compare it with --fast 0)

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

const browser = await chromium.launch({
	channel: 'chrome',
	headless: !args.headed,
	args: ['--enable-unsafe-webgpu']
});
let code = 0;
try {
	// The steps find controls by their English names: keep the UI in English whatever the OS language
	const page = await browser.newPage({ viewport: { width: 1280, height: 1600 }, locale: 'en-US' });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto(`${url}/?models=${encodeURIComponent(models)}`);
	// The page is prerendered: its controls show before the app has started, and a click then
	// does nothing. Wait for the app, as e2e/started.ts does.
	await page.locator('html[data-ready]').waitFor({ state: 'attached' });
	await page.getByRole('radio', { name: 'Pro' }).click();
	await page.getByRole('radio', { name: /YuE2-3B/ }).click();
	await page.getByRole('radio', { name: /WebGPU/ }).click();
	await page.locator('#weights').selectOption(args.quant ?? 'Q6_K');
	await page.locator('#decoder').selectOption(args.decoder ?? 'map-vae');
	await page.getByRole('combobox', { name: 'Apply a preset' }).selectOption('ruach');
	await page.locator('#duration').fill(String(args.duration ?? 10));
	await page.getByLabel(/Keep these seeds/).check();
	await page.locator('#lmseed').fill(String(args.lmSeed ?? 42));
	await page.locator('#seed').fill(String(args.seed ?? 42));
	if (args.fast !== undefined)
		await page.getByLabel(/Faster GPU kernels/).setChecked(String(args.fast) !== '0');
	await page.getByRole('button', { name: 'Make the song', exact: true }).click();
	await page.getByRole('heading', { name: 'Done' }).waitFor({ timeout: 30 * 60_000 });
	// the newest take, from the app's IndexedDB store
	const take = await page.evaluate(async () => {
		const db = await new Promise((res, rej) => {
			const r = indexedDB.open('yue2-web', 1);
			r.onsuccess = () => res(r.result);
			r.onerror = () => rej(r.error);
		});
		let all = [];
		// the take is stored just after the run ends
		for (let i = 0; i < 120 && !all.length; i++) {
			all = await new Promise((res, rej) => {
				const r = db.transaction('takes').objectStore('takes').getAll();
				r.onsuccess = () => res(r.result);
				r.onerror = () => rej(r.error);
			});
			if (!all.length) await new Promise((r) => setTimeout(r, 500));
		}
		const t = all.sort((a, b) => b.createdAt - a.createdAt)[0];
		const bytes = await t.wav.arrayBuffer();
		const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
		return {
			selection: t.selection,
			request: { ...t.request, lyrics: undefined, style: undefined },
			lmSeed: t.lmSeed,
			seed: t.seed,
			frames: t.frames,
			truncated: t.truncated,
			score: t.score,
			abcIds: t.abcIds ?? null,
			tokens: t.tokens,
			tokensSha256: hex(await crypto.subtle.digest('SHA-256', Int32Array.from(t.tokens))),
			wavBytes: bytes.byteLength,
			wavSha256: hex(await crypto.subtle.digest('SHA-256', bytes))
		};
	});
	const out = { ...take, errors };
	if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 1));
	console.log(
		JSON.stringify(
			{ ...out, tokens: `${take.tokens.length} tokens`, abcIds: take.abcIds?.length },
			null,
			1
		)
	);
	if (errors.length) code = 1;
} catch (e) {
	console.error(e);
	code = 1;
} finally {
	await browser.close();
}
process.exit(code);
