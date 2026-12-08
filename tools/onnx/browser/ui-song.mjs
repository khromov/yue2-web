// One short song through the main UI with the onnx-webgpu engine (Playwright, Chrome).
//   node tools/onnx/browser/ui-song.mjs [--url http://localhost:5180/] [--models http://localhost:8091]
//        [--model 'YuE2-3B (base)'] [--seconds 10] [--persistent]
// --models hf: no override, the files come from Hugging Face at the revisions pinned in the app.
// --persistent: a real on-disk Chrome profile (OPFS on disk, as for a user) in a temp folder,
// deleted at the end (Playwright's default context keeps OPFS in memory).
// Prints the outcome, the page's errors and the footprint of Chrome's GPU process over time.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const url = opt('--url', 'http://localhost:5180/');
const models = opt('--models', 'http://localhost:8091');
const model = opt('--model', 'YuE2-3B (base)');
const seconds = opt('--seconds', '10');

const procs = () =>
	execFileSync('ps', ['-Ao', 'pid,ppid,command'], { encoding: 'utf8' })
		.split('\n')
		.map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
		.filter(Boolean)
		.map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] }));
const isMain = (p) =>
	p.cmd.includes('/MacOS/Google Chrome ') && p.cmd.includes('--remote-debugging-pipe');
const before = new Set(
	procs()
		.filter(isMain)
		.map((p) => p.pid)
);
const launch = { channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] };
const profile = argv.includes('--persistent')
	? mkdtempSync(join(tmpdir(), 'yue2-onnx-profile-'))
	: null;
// The steps find controls by their English names: keep the UI in English whatever the OS language
const locale = 'en-US';
const browser = profile
	? await chromium.launchPersistentContext(profile, { ...launch, locale })
	: await chromium.launch(launch);
const main = procs().find((p) => isMain(p) && !before.has(p.pid))?.pid;
const timeline = [];
const t0 = Date.now();
let peak = 0;
const sampler = setInterval(() => {
	try {
		const gpu = procs().find((p) => p.ppid === main && p.cmd.includes('GPU'))?.pid;
		if (!gpu) return;
		const mb = Number(
			execFileSync('footprint', ['-p', String(gpu)], { encoding: 'utf8' }).match(
				/Footprint: (\d+) MB/
			)?.[1] ?? 0
		);
		peak = Math.max(peak, mb);
		const last = timeline[timeline.length - 1];
		if (!last || Math.abs(last[1] - mb) >= 250)
			timeline.push([Math.round((Date.now() - t0) / 1000), mb]);
	} catch {
		/* gone */
	}
}, 1000);

const errors = [];
const stages = [];
let result = 'unknown';
try {
	const page = profile
		? (browser.pages()[0] ?? (await browser.newPage()))
		: await browser.newPage({ locale });
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => {
		if (m.type() === 'error') errors.push(m.text());
	});
	await page.goto(models === 'hf' ? url : `${url}?models=${encodeURIComponent(models)}`);
	// The page is prerendered: its controls show before the app has started, and a click then
	// does nothing. Wait for the app, as e2e/started.ts does.
	await page.locator('html[data-ready]').waitFor({ state: 'attached' });
	// the engine picker and the models' names are Pro mode's
	await page.getByRole('radio', { name: 'Pro' }).click();
	await page.getByRole('radio', { name: /ONNX Runtime Web/ }).click();
	await page.getByRole('radio', { name: new RegExp(model.replace(/[()]/g, '\\$&')) }).click();
	await page.getByRole('radio', { name: 'Simple' }).click();
	await page.locator('#duration').fill(seconds);
	await page.getByRole('button', { name: 'Make the song' }).click();
	// stage labels as the run panel shows them, until Done or an error
	const deadline = Date.now() + 20 * 60_000;
	let last = '';
	while (Date.now() < deadline) {
		if (await page.getByRole('heading', { name: 'Done' }).isVisible()) {
			result = 'done';
			break;
		}
		const err = page.locator('.error, [role="alert"]');
		if ((await err.count()) && (await err.first().isVisible())) {
			result = 'error: ' + (await err.first().innerText()).slice(0, 400);
			break;
		}
		const head = await page
			.locator('section h2, section h3')
			.allInnerTexts()
			.catch(() => []);
		const now = head.join(' | ').slice(0, 200);
		if (now !== last) {
			stages.push([Math.round((Date.now() - t0) / 1000), now]);
			last = now;
		}
		await page.waitForTimeout(2000);
	}
	if (result === 'done') {
		const src = await page.locator('article.take audio').first().getAttribute('src');
		result += ` (audio ${src?.slice(0, 12)}…, ${await page.locator('article.take').count()} take)`;
	}
} finally {
	clearInterval(sampler);
	await browser.close();
	if (profile) rmSync(profile, { recursive: true, force: true });
}
console.log(
	JSON.stringify(
		{ result, errors, profile, gpuProcessPeakMB: peak, gpuProcessTimeline: timeline, stages },
		null,
		1
	)
);
