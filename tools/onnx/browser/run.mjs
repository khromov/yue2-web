// Drives /dev/onnx in Chrome (Playwright) and prints the JSON result of one call on
// window.yue2onnx. Usage:
//   node tools/onnx/browser/run.mjs [--headed] [--url http://localhost:5180/dev/onnx] <fn> [json args...]
// The dev server must be running (npm run dev -- --port 5180), and the local model mirror on 8091.
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2);
let headed = false;
let url = 'http://localhost:5180/dev/onnx';
let timeout = 30 * 60_000;
while (argv[0]?.startsWith('--')) {
	const a = argv.shift();
	if (a === '--headed') headed = true;
	else if (a === '--url') url = argv.shift();
	else if (a === '--timeout') timeout = Number(argv.shift()) * 1000;
}
const fn = argv.shift();
const args = argv.map((a) => JSON.parse(a));

const browser = await chromium.launch({
	channel: 'chrome',
	headless: !headed,
	args: ['--enable-unsafe-webgpu', '--enable-features=WebGPUExperimentalFeatures']
});
let code = 0;
try {
	const page = await browser.newPage();
	page.on('console', (m) => {
		const t = m.text();
		if (!t.includes('[vite]')) console.error(`[page:${m.type()}] ${t}`);
	});
	page.on('pageerror', (e) => console.error('[pageerror]', e.message));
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
	console.log(JSON.stringify(res, null, 1));
	if (!res.ok) code = 1;
} finally {
	await browser.close();
}
process.exit(code);
