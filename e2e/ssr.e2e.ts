// The prerendered page of Quick song (the front page: front.e2e.ts): whole and in English without
// JavaScript (visitors without it, crawlers).
// In the browser it hydrates as it was rendered, then shows the visitor's language and saved
// settings without showing the English or default page first (src/lib/ui/hold.ts).
import { expect, test, type Page } from '@playwright/test';
import { started } from './started';

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false });

	test('the page is all there, in English', async ({ page }) => {
		await page.goto('/quick');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page).toHaveTitle('Quick song · YuE2: a whole song from your lyrics and a style');
		await expect(page.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			/^Make full songs with vocals from your lyrics and a style/
		);
		// the header, in simple mode
		await expect(page.getByRole('radio', { name: 'Simple' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await expect(page.getByRole('link', { name: 'GitHub' })).toBeVisible();
		// and the way back to the editor
		await expect(page.getByRole('link', { name: 'The studio' })).toHaveAttribute('href', './');
		// the hero
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			/Music generation with vocals,\s*free and local\./
		);
		// the song, with the default style and lyrics
		await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
		await expect(page.getByRole('combobox', { name: 'Style' })).toHaveValue(/^English, indie folk/);
		await expect(page.getByRole('textbox', { name: 'Lyrics' })).toHaveValue(/^\[Verse\]\nI left/);
		// the model, in plain words
		const model = page.getByRole('region', { name: 'Model' });
		await expect(model.getByRole('radio', { name: /^Better/ })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await expect(page.getByRole('button', { name: 'Make the song' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
		const footer = page.locator('footer');
		await expect(footer).toContainText('Pipeline ported from yue2.cpp (MIT).');
		await expect(footer.getByRole('link', { name: 'yue2.cpp' })).toHaveAttribute(
			'href',
			'https://github.com/ServeurpersoCom/yue2.cpp'
		);
		await expect(footer.getByRole('link', { name: 'LAME' })).toBeVisible();
		// the commit the site was built from, short, linked to the full one on GitHub
		await expect(footer).toContainText(/\(LGPL, source\)\. Version [0-9a-f]{7}\./);
		const commit = footer.getByRole('link', { name: /^[0-9a-f]{7}$/ });
		const short = (await commit.textContent())?.trim();
		await expect(commit).toHaveAttribute(
			'href',
			new RegExp(`^https://github\\.com/khromov/yue2-web/commit/${short}[0-9a-f]{33}$`)
		);
	});

	test.describe('in a Swedish browser', () => {
		test.use({ locale: 'sv-SE' });

		test('the English page shows: nothing holds it', async ({ page }) => {
			await page.goto('/quick');
			await expect(page.locator('html')).toHaveAttribute('lang', 'en');
			await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
			await expect(page.getByRole('button', { name: 'Make the song' })).toBeVisible();
			await expect(page.locator('footer')).toBeVisible();
		});
	});
});

interface Watch {
	/** The page was held at some point. */
	held: boolean;
	/** What the visitor saw: the song panel's heading and the mode, while the page was shown. */
	seen: string[];
	/** The first element each selector found: the prerendered one. */
	first: Record<string, Element | null>;
}

/**
 * Installed before the page loads: what the page shows on every change and before every frame,
 * and its prerendered elements, to tell a hydrated page from one rendered again.
 */
function watch() {
	const w = { held: false, seen: [], first: {} } as Watch;
	(window as unknown as { watch: Watch }).watch = w;
	const check = () => {
		if (document.documentElement.hasAttribute('data-hold')) w.held = true;
		if (!document.body) return;
		for (const selector of [
			'#hero-title',
			'.compose h2',
			'.dock .go',
			'footer',
			'footer a[href*="/commit/"]'
		]) {
			w.first[selector] ??= document.querySelector(selector);
		}
		if (getComputedStyle(document.body).visibility !== 'visible') return;
		const heading = document.querySelector('.compose h2')?.textContent;
		const mode = document.querySelector('.modes [aria-checked="true"]')?.textContent?.trim();
		const state = `${heading} · ${mode}`;
		if (heading && !w.seen.includes(state)) w.seen.push(state);
	};
	new MutationObserver(check).observe(document, {
		childList: true,
		subtree: true,
		characterData: true,
		attributes: true
	});
	const frame = () => {
		check();
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}

/**
 * Once the app has started: what the visitor saw, whether the prerendered page was kept, and
 * the page's language and hold now.
 */
async function report(page: Page) {
	await started(page);
	return page.evaluate(() => {
		const w = (window as unknown as { watch: Watch }).watch;
		const root = document.documentElement;
		return {
			held: w.held,
			seen: w.seen,
			hydrated: Object.entries(w.first).every(
				([selector, element]) => element !== null && document.querySelector(selector) === element
			),
			lang: root.lang,
			stillHeld: root.hasAttribute('data-hold') || root.hasAttribute('aria-busy')
		};
	});
}

test.describe('hydration', () => {
	/** Svelte's hydration warnings (in production: links to svelte.dev/e/…) and page errors. */
	let problems: string[];

	test.beforeEach(async ({ page }) => {
		problems = [];
		page.on('console', (m) => {
			if (/hydrat|svelte\.dev\/e\//i.test(m.text())) problems.push(m.text());
		});
		page.on('pageerror', (e) => problems.push(e.message));
		await page.addInitScript(watch);
	});

	test('an English visitor gets the page at once, never held, hydrated as rendered', async ({
		page
	}) => {
		await page.goto('/quick');
		expect(await report(page)).toEqual({
			held: false,
			seen: ['Your song · Simple'],
			hydrated: true,
			lang: 'en',
			stillHeld: false
		});
		expect(problems).toEqual([]);
	});

	for (const [locale, seen, lang] of [
		['sv-SE', 'Din låt · Enkel', 'sv'],
		['uk-UA', 'Ваша пісня · Простий', 'uk']
	]) {
		test.describe(`a ${locale} browser`, () => {
			test.use({ locale });

			test('sees its language only, after hydrating the English page', async ({ page }) => {
				await page.goto('/quick');
				expect(await report(page)).toEqual({
					held: true,
					seen: [seen],
					hydrated: true,
					lang,
					stillHeld: false
				});
				expect(problems).toEqual([]);
			});
		});
	}

	test.describe('a sv-SE browser', () => {
		test.use({ locale: 'sv-SE' });

		test('stays held through a refused service worker registration', async ({ page }) => {
			// storage or cookies blocked: the registration SvelteKit makes as the page loads is
			// refused, Chromium's way and Firefox's, while the page is still held
			await page.addInitScript(() => {
				new MutationObserver((_, observer) => {
					if (!document.documentElement.hasAttribute('data-hold')) return;
					observer.disconnect();
					void Promise.reject(
						new TypeError(
							"Failed to register a ServiceWorker for scope ('/') with script ('/service-worker.js'): The user denied permission to use Service Worker."
						)
					);
					void Promise.reject(new DOMException('The operation is insecure.', 'SecurityError'));
				}).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-hold'] });
			});
			await page.goto('/quick');
			expect(await report(page)).toEqual({
				held: true,
				seen: ['Din låt · Enkel'],
				hydrated: true,
				lang: 'sv',
				stillHeld: false
			});
			expect(problems).toHaveLength(2);
		});
	});

	test('a visitor with saved Pro-mode settings sees Pro mode only', async ({ page }) => {
		const stored = () => page.evaluate(() => localStorage.getItem('yue2.settings.v1'));
		await page.goto('/quick');
		await started(page);
		await page.getByRole('radio', { name: 'Pro' }).click();
		await expect.poll(stored).toContain('"mode":"pro"');

		await page.reload();
		expect(await report(page)).toEqual({
			held: true,
			seen: ['Your song · Pro'],
			hydrated: true,
			lang: 'en',
			stillHeld: false
		});
		await expect(page.getByRole('heading', { name: 'Generation', exact: true })).toBeVisible();
		expect(problems).toEqual([]);
	});

	test('settings back at their defaults are not stored: the next visit is not held', async ({
		page
	}) => {
		const stored = () => page.evaluate(() => localStorage.getItem('yue2.settings.v1'));
		await page.goto('/quick');
		await started(page);
		await page.getByRole('radio', { name: 'Pro' }).click();
		await expect.poll(stored).toContain('"mode":"pro"');
		await page.getByRole('radio', { name: 'Simple' }).click();
		await expect.poll(stored).toBeNull();

		await page.reload();
		expect((await report(page)).held).toBe(false);
		expect(problems).toEqual([]);
	});

	test('settings saved whole by an older version are written back as what differs', async ({
		page
	}) => {
		const stored = () => page.evaluate(() => localStorage.getItem('yue2.settings.v1'));
		// a file of the site, so that the app doesn't run (and save) before the next visit
		await page.goto('/robots.txt');
		await page.evaluate(() =>
			localStorage.setItem(
				'yue2.settings.v1',
				JSON.stringify({
					mode: 'pro',
					keepSeeds: false,
					selection: {
						engine: 'webgpu-gguf',
						model: 'ftw-4.6b',
						weights: 'Q6_K',
						decoder: 'rs-x3-v1'
					},
					request: { duration: 30, fast: true, renamed: 1 },
					gone: true
				})
			)
		);
		await page.goto('/quick');
		expect(await report(page)).toMatchObject({ held: true, seen: ['Your song · Pro'] });
		// the decoder was the default then, which a whole copy can't tell from a choice: it stays
		expect(JSON.parse((await stored()) ?? '')).toEqual({
			mode: 'pro',
			selection: { decoder: 'rs-x3-v1' }
		});
		expect(problems).toEqual([]);
	});

	test('the decoder an engine falls back on is not kept as the visitor’s choice', async ({
		page
	}) => {
		const stored = () =>
			page.evaluate(
				() => JSON.parse(localStorage.getItem('yue2.settings.v1') ?? 'null') as unknown
			);
		const onnx = { engine: 'onnx-webgpu', weights: 'q8' };
		await page.goto('/robots.txt');
		await page.evaluate(
			(selection) =>
				localStorage.setItem('yue2.settings.v1', JSON.stringify({ mode: 'pro', selection })),
			onnx
		);
		await page.goto('/quick');
		await started(page);
		const decoder = page.getByLabel('Decoder', { exact: true });
		// the ONNX engine has no RS x3 v2
		await expect(decoder).toHaveValue('rs-x3-v1');
		expect(await stored()).toEqual({ mode: 'pro', selection: onnx });
		await page.getByRole('radio', { name: 'WebGPU · GGUF' }).click();
		await expect(decoder).toHaveValue('rs-x3-v2');
		await expect.poll(stored).toEqual({ mode: 'pro' });
		// a decoder the visitor chose goes along, there and back
		await decoder.selectOption('map-vae');
		await page.getByRole('radio', { name: 'ONNX Runtime Web' }).click();
		await expect(decoder).toHaveValue('map-vae');
		await page.getByRole('radio', { name: 'WebGPU · GGUF' }).click();
		await expect.poll(stored).toEqual({ mode: 'pro', selection: { decoder: 'map-vae' } });
		expect(problems).toEqual([]);
	});

	test('a ?mock visit runs the stand-in engine without saving it over the saved selection', async ({
		page
	}) => {
		const stored = () => page.evaluate(() => localStorage.getItem('yue2.settings.v1'));
		await page.goto('/robots.txt');
		await page.evaluate(() =>
			localStorage.setItem('yue2.settings.v1', JSON.stringify({ selection: { model: 'yue2-3b' } }))
		);
		await page.goto('/quick?mock');
		expect(await report(page)).toMatchObject({ held: true, hydrated: true, stillHeld: false });
		await page.getByRole('radio', { name: 'Pro' }).click();
		await expect(page.getByRole('radio', { name: 'Mock' })).toBeChecked();
		await expect.poll(stored).toContain('"mode":"pro"');
		expect(JSON.parse((await stored()) ?? '')).toEqual({
			mode: 'pro',
			selection: { model: 'yue2-3b' }
		});
		expect(problems).toEqual([]);
	});

	test('a saved model and decoder outlive an engine this version no longer has', async ({
		page
	}) => {
		const stored = () => page.evaluate(() => localStorage.getItem('yue2.settings.v1'));
		await page.goto('/robots.txt');
		await page.evaluate(() =>
			localStorage.setItem(
				'yue2.settings.v1',
				JSON.stringify({ selection: { engine: 'gone', model: 'yue2-3b', decoder: 'map-vae' } })
			)
		);
		await page.goto('/quick');
		expect(await report(page)).toMatchObject({ held: true, hydrated: true, stillHeld: false });
		const model = page.getByRole('region', { name: 'Model' });
		await expect(model.getByRole('radio', { name: /^Faster/ })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		// written back without the stale engine
		await expect.poll(stored).not.toContain('gone');
		const selection = (JSON.parse((await stored()) ?? '{}') as { selection?: object }).selection;
		expect(selection).toMatchObject({ model: 'yue2-3b', decoder: 'map-vae' });
		expect(selection).not.toHaveProperty('engine');
		expect(problems).toEqual([]);
	});
});

test.describe('a Swedish visitor whose app fails to start', () => {
	test.use({ locale: 'sv-SE' });
	const song = (page: Page) => page.getByRole('heading', { name: 'Your song' });

	/** The English page as prerendered: shown, lang="en", nothing held or busy. */
	async function expectEnglishPage(page: Page, timeout: number) {
		await expect(song(page)).toBeVisible({ timeout });
		const html = page.locator('html');
		await expect(html).toHaveAttribute('lang', 'en');
		await expect(html).not.toHaveAttribute('data-hold');
		await expect(html).not.toHaveAttribute('aria-busy');
	}

	test('gets the English page at once when the app fails to load', async ({ page }) => {
		await page.route('**/_app/immutable/entry/**', (route) => route.abort());
		await page.goto('/quick', { waitUntil: 'domcontentloaded' });
		// well before the timer of app.html (12 s)
		await expectEnglishPage(page, 3_000);
	});

	test('gets the English page at once when the app throws as it loads', async ({ page }) => {
		// the app's entry module throws as it runs: SvelteKit's boot rejects with that error
		await page.route('**/_app/immutable/entry/app.*.js', async (route) => {
			const response = await route.fetch();
			const body = `${await response.text()}\nthrow new Error('a startup error');\n`;
			await route.fulfill({ response, body });
		});
		await page.goto('/quick', { waitUntil: 'domcontentloaded' });
		await expectEnglishPage(page, 3_000);
	});

	test('gets the page at once when the app’s start throws in the browser', async ({ page }) => {
		// once the page is held, reading the browser's languages (startLocale(), in the layout's
		// onMount) throws
		await page.addInitScript(() => {
			new MutationObserver((_, observer) => {
				if (!document.documentElement.hasAttribute('data-hold')) return;
				observer.disconnect();
				Object.defineProperty(navigator, 'languages', {
					get() {
						throw new Error('a startup error');
					}
				});
			}).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-hold'] });
		});
		await page.goto('/quick', { waitUntil: 'domcontentloaded' });
		const html = page.locator('html');
		await expect(html).toHaveAttribute('data-ready', '', { timeout: 3_000 });
		await expect(html).not.toHaveAttribute('data-hold');
		await expect(html).not.toHaveAttribute('aria-busy');
		await expect(html).toHaveAttribute('lang', 'en');
		await expect(page.locator('body')).toBeVisible();
	});

	test('gets the English page when the timer of app.html runs out, if the app hangs', async ({
		page
	}) => {
		await page.route('**/_app/immutable/entry/**', () => {}); // never answered
		const t0 = Date.now();
		await page.goto('/quick', { waitUntil: 'domcontentloaded' });
		await expect(page.locator('html')).toHaveAttribute('data-hold');
		await expect(song(page)).toBeHidden();
		// the timer is 12 s from the start of the page: shown by then, with some slack, and not
		// much before (nothing else let go of it)
		await expectEnglishPage(page, 18_000);
		expect(Date.now() - t0).toBeGreaterThan(10_000);
	});
});
