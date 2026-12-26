// The service worker: after one online visit the app loads and makes songs offline (mock engine), on
// both of its pages.
// Runs at the root and under the production base path (playwright.config.ts): every URL here is
// relative to the project's baseURL.
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Response } from '@playwright/test';
import { started } from './started';
import { goTo, makeSong as makeStudioSong, pastIntro } from './studio';

const WASM_DIR = '_app/immutable/workers/assets';

test('after one online visit, the app reloads, opens, makes and exports a song offline', async ({
	page,
	context
}) => {
	test.setTimeout(180_000);
	// onnxruntime-web's JSPI build for the engine worker, as built by the web servers (its name
	// is the same in every build: a content hash)
	const wasm = readdirSync(
		resolve(import.meta.dirname, '../.svelte-kit/output/client', WASM_DIR)
	).find((name) => name.includes('.jspi') && name.endsWith('.wasm'));
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const takes = page.locator('article.take');

	async function makeSong() {
		await page.getByRole('radio', { name: 'Simple' }).click();
		const style = page.getByRole('combobox', { name: 'Style' });
		await style.fill('');
		await style.pressSequentially('English, pop, female vocal, pia');
		await expect(page.getByRole('option', { name: /^piano Instruments/ })).toBeVisible({
			timeout: 30_000
		});
		await style.press('ArrowDown');
		await style.press('Enter');
		await expect(style).toHaveValue('English, pop, female vocal, piano, ');
		await page.getByRole('button', { name: 'Make the song' }).click();
		await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	}
	/** Fetch and compile the .wasm the way onnxruntime-web does. */
	const compileWasm = () =>
		page.evaluate(async (url) => {
			try {
				await WebAssembly.compileStreaming(fetch(url));
				return true;
			} catch {
				return false;
			}
		}, `${WASM_DIR}/${wasm}`);
	const cachedUrls = () =>
		page.evaluate(async () => {
			const urls: string[] = [];
			for (const key of await caches.keys()) {
				if (key === 'yue2-vocabulary') continue;
				for (const request of await (await caches.open(key)).keys()) urls.push(request.url);
			}
			return urls;
		});

	// Online: the first visit installs the service worker, which then takes control of the page
	await page.goto('./quick?mock');
	await started(page);
	// the engine picker is Pro mode's (makeSong() goes back to simple mode)
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByRole('radio', { name: 'Mock' })).toBeChecked();
	await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
		timeout: 60_000
	});
	const base = new URL('./', page.url()).href;
	// A song online fetches what isn't the service worker's: the tokenizer (OPFS) and the
	// style vocabulary (its own cache), both from Hugging Face
	await makeSong();
	await expect(takes).toHaveCount(1);

	// Beside the app's own vocabulary cache, the service worker kept only this app's files, all
	// under its base path: nothing from another origin, no model file (the tokenizer came with a
	// Range request), and no .wasm yet (cached on first use; the mock engine uses none)
	const cached = await cachedUrls();
	expect(cached.length).toBeGreaterThan(0);
	expect(cached.filter((url) => !url.startsWith(base))).toEqual([]);
	expect(cached.filter((url) => /tiktoken|\.gguf|\.onnx|\.wasm/.test(url))).toEqual([]);
	// License texts and source archives stay on the network
	expect(cached.filter((url) => url.includes('/licenses/'))).toEqual([]);

	// The ONNX engine's .wasm: cached the first time it is used, and only that one
	expect(wasm).toBeDefined();
	expect(await compileWasm()).toBe(true);
	await expect
		.poll(async () => (await cachedUrls()).filter((url) => url.endsWith('.wasm')))
		.toEqual([`${base}${WASM_DIR}/${wasm}`]);

	// Offline, with the HTTP cache emptied: whatever loads now comes from the service worker
	const cdp = await context.newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await context.setOffline(true);
	// Requests the service worker sent itself and lost to the network (Chromium reports them)
	const lost: string[] = [];
	context.on('requestfailed', (r) => {
		if (r.serviceWorker()) lost.push(r.url());
	});
	// The app's JS, CSS, fonts, worker and .wasm as they reach the page and the engine worker
	const files: Response[] = [];
	context.on('response', (r) => {
		if (r.url().includes('/_app/immutable/')) files.push(r);
	});
	// The network is gone (version.json is never cached)...
	const online = await page.evaluate(async () => {
		try {
			await fetch('_app/version.json', { cache: 'no-store' });
			return true;
		} catch {
			return false;
		}
	});
	expect(online).toBe(false);

	// ...yet the app reloads: the service worker tried the network first, then its cache
	const reloaded = await page.reload();
	expect(reloaded?.fromServiceWorker()).toBe(true);
	expect(lost).toContain(page.url());
	await started(page);
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByRole('radio', { name: 'Mock' })).toBeChecked();
	await expect(takes).toHaveCount(1);

	// and makes a song, its lazily loaded engine code and worker included
	await makeSong();
	await expect(takes).toHaveCount(2);
	expect(await compileWasm()).toBe(true);
	// and exports it as an MP3 (the encoder's worker and LAME chunk are precached)
	const [download] = await Promise.all([
		page.waitForEvent('download', { timeout: 60_000 }),
		takes.first().getByRole('button', { name: 'Download MP3' }).click()
	]);
	expect(download.suggestedFilename()).toMatch(/\.mp3$/);
	const mp3 = await readFile(await download.path());
	expect(mp3.subarray(0, 3).toString('latin1')).toBe('ID3');
	expect(mp3.length).toBeGreaterThan(10_000);
	const urls = files.map((r) => r.url());
	expect(urls.some((url) => url.includes('/workers/') && url.endsWith('.js'))).toBe(true);
	expect(urls.some((url) => /\/workers\/mp3\.worker-[^/]+\.js$/.test(url))).toBe(true);
	expect(urls.some((url) => url.endsWith('.css'))).toBe(true);
	expect(urls.some((url) => url.endsWith('.wasm'))).toBe(true);
	expect(files.filter((r) => !r.fromServiceWorker()).map((r) => r.url())).toEqual([]);

	// The page in a new tab, without its query string
	const tab = await context.newPage();
	await pastIntro(tab);
	tab.on('pageerror', (e) => errors.push(e.message));
	const opened = await tab.goto('./quick');
	expect(opened?.fromServiceWorker()).toBe(true);
	expect(lost).toContain(tab.url());
	// the app itself started offline, not only its prerendered page
	await started(tab);
	await expect(tab.locator('#hero-title')).toBeVisible();
	await expect(tab.getByRole('radio', { name: 'Simple' })).toBeVisible();
	await expect(tab.locator('article.take')).toHaveCount(2);

	// The base URL, the editor: its page is precached, and so is the studio that takes its place
	const editor = await tab.goto('./');
	expect(editor?.fromServiceWorker()).toBe(true);
	expect(lost).toContain(tab.url());
	await started(tab);
	await expect(tab.locator('#about-title')).toHaveCount(0);

	// It works there, too: its workers, worklets and encoders are all in the cache
	await tab.goto('./?mock');
	await started(tab);
	await makeStudioSong(tab);
	await goTo(tab, 'Export');
	await tab.getByRole('radio', { name: 'MP3' }).check({ force: true });
	await tab.getByRole('button', { name: 'Make the file' }).click();
	const [mix] = await Promise.all([
		tab.waitForEvent('download', { timeout: 60_000 }),
		tab.getByRole('button', { name: 'Save the file' }).click({ timeout: 60_000 })
	]);
	expect(mix.suggestedFilename()).toBe('Nearly there.mp3');
	expect((await readFile(await mix.path())).length).toBeGreaterThan(100_000);

	expect(errors).toEqual([]);
});
