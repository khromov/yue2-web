// Drives /dev/onnx in Chrome (Playwright) and prints the JSON result of one call on
// window.yue2onnx. Usage:
//   node tools/onnx/browser/run.mjs [--headed] [--gpumem] [--persistent] [--jspi|--asyncify]
//        [--url http://localhost:5180/dev/onnx] <fn> [json args...]
// The dev server must be running (npm run dev -- --port 5180), and the local model mirror on 8091.
// --gpumem samples the footprint of Chrome's GPU process (Metal allocations land there on macOS)
// every 0.5 s and reports the peak as gpuProcessPeakMB.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
let headed = false;
// --persistent: a real on-disk profile (OPFS on disk, as for a user) in a temp dir, deleted at the end
let persistent = false;
let gpumem = false;
let build = null;
let ep = null;
let globals = null;
let url = 'http://localhost:5180/dev/onnx';
let timeout = 30 * 60_000;
while (argv[0]?.startsWith('--')) {
	const a = argv.shift();
	if (a === '--headed') headed = true;
	else if (a === '--persistent') persistent = true;
	else if (a === '--gpumem') gpumem = true;
	else if (a === '--jspi') build = 'jspi';
	else if (a === '--asyncify') build = 'asyncify';
	else if (a === '--url') url = argv.shift();
	else if (a === '--timeout') timeout = Number(argv.shift()) * 1000;
	else if (a === '--ep') ep = JSON.parse(argv.shift());
	else if (a === '--globals') globals = JSON.parse(argv.shift());
}
const fn = argv.shift();
const args = argv.map((a) => JSON.parse(a));

const processes = () =>
	execFileSync('ps', ['-Ao', 'pid,ppid,command'], { encoding: 'utf8' })
		.split('\n')
		.map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
		.filter(Boolean)
		.map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] }));
const isMain = (p) =>
	p.cmd.includes('/MacOS/Google Chrome ') && p.cmd.includes('--remote-debugging-pipe');
const before = new Set(
	processes()
		.filter(isMain)
		.map((p) => p.pid)
);

const launchArgs = ['--enable-unsafe-webgpu', '--enable-features=WebGPUExperimentalFeatures'];
const profile = persistent ? mkdtempSync(join(tmpdir(), 'yue2-onnx-profile-')) : null;
const context = profile
	? await chromium.launchPersistentContext(profile, {
			channel: 'chrome',
			headless: !headed,
			args: launchArgs
		})
	: null;
const browser = context
	? context.browser()
	: await chromium.launch({ channel: 'chrome', headless: !headed, args: launchArgs });
// our Chrome: the main process that was not there before the launch (other agents run Chrome too)
const mainPid = processes().find((p) => isMain(p) && !before.has(p.pid))?.pid;

let peakMB = 0;
let sampler = null;
const timeline = [];
const t0 = Date.now();
if (gpumem) {
	const findGpu = () => processes().find((p) => p.ppid === mainPid && p.cmd.includes('GPU'))?.pid;
	sampler = setInterval(() => {
		try {
			const pid = findGpu();
			if (!pid) return;
			const fp = execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8' });
			const mb = Number(fp.match(/Footprint: (\d+) MB/)?.[1] ?? 0);
			peakMB = Math.max(peakMB, mb);
			const last = timeline[timeline.length - 1];
			if (!last || Math.abs(last[1] - mb) >= 100) timeline.push([(Date.now() - t0) / 1000, mb]);
		} catch {
			/* the process went away */
		}
	}, 500);
}

let code = 0;
try {
	const page = context
		? (context.pages()[0] ?? (await context.newPage()))
		: await browser.newPage();
	page.on('console', (m) => {
		const t = m.text();
		if (!t.includes('[vite]')) console.error(`[page:${m.type()}] ${t}`);
	});
	page.on('pageerror', (e) => console.error('[pageerror]', e.message));
	if (build) await page.addInitScript((b) => (globalThis.__onnxOrtBuild = b), build);
	if (ep) await page.addInitScript((o) => (globalThis.__onnxEpOptions = o), ep);
	if (globals) await page.addInitScript((g) => Object.assign(globalThis, g), globals);
	await page.goto(url);
	await page.waitForFunction(
		() => document.querySelector('#status')?.textContent === 'ready',
		null,
		{
			timeout: 120_000
		}
	);
	page.setDefaultTimeout(timeout);
	const res = await page.evaluate(
		async ([fn, args]) => {
			const api = window.yue2onnx;
			try {
				return { ok: true, value: await api[fn](...args) };
			} catch (e) {
				return { ok: false, error: String(e && e.stack ? e.stack : e) };
			}
		},
		[fn, args]
	);
	if (sampler) {
		res.gpuProcessPeakMB = peakMB;
		res.gpuProcessTimeline = timeline;
	}
	console.log(JSON.stringify(res, null, 1));
	if (!res.ok) code = 1;
} finally {
	if (sampler) clearInterval(sampler);
	if (context) await context.close();
	else await browser.close();
	if (profile) rmSync(profile, { recursive: true, force: true });
}
process.exit(code);
