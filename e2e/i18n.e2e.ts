// The UI languages: the switch, its memory across reloads, the way back to automatic, and
// detection from the browser's languages.
import { expect, test } from '@playwright/test';
import { started } from './started';

/**
 * Flags any moment the visitor sees English UI text (they must not, when Swedish is stored). The
 * prerendered page is English, held hidden until the app has switched: only text on screen counts
 * (innerText leaves hidden text out), checked on every change to the page and before every frame.
 */
function watchForEnglish() {
	const w = window as unknown as { sawEnglish: boolean; englishMarkup: boolean };
	w.sawEnglish = false;
	w.englishMarkup = false;
	const check = () => {
		if (!document.body) return;
		if (document.body.textContent?.includes('Your song')) w.englishMarkup = true;
		if (document.body.innerText.includes('Your song')) w.sawEnglish = true;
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

test('Svenska persists over a reload, then Українська, then back to automatic', async ({
	page
}) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.addInitScript(watchForEnglish);
	const html = page.locator('html');
	const stored = () => page.evaluate(() => localStorage.getItem('yue2.locale'));

	// Playwright's browser is en-US: English, with nothing stored
	await page.goto('/quick?mock');
	await started(page);
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'en');
	const language = page.getByRole('combobox', { name: 'Language' });
	await expect(language).toHaveValue('auto');

	await language.selectOption('sv');
	await expect(page.getByRole('heading', { name: 'Din låt' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Skapa låten' })).toBeVisible();
	await expect(page.getByRole('combobox', { name: 'Stil' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'sv');
	expect(await stored()).toBe('sv');

	await page.reload();
	await started(page);
	await expect(page.getByRole('heading', { name: 'Din låt' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'sv');
	await expect(language).toHaveValue('sv');
	// the page was prerendered in English, yet none of it showed on the way to Swedish
	const seen = await page.evaluate(() => {
		const w = window as unknown as { sawEnglish: boolean; englishMarkup: boolean };
		return { sawEnglish: w.sawEnglish, englishMarkup: w.englishMarkup };
	});
	expect(seen.englishMarkup).toBe(true);
	expect(seen.sawEnglish).toBe(false);

	await language.selectOption('uk');
	await expect(page.getByRole('heading', { name: 'Ваша пісня' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'uk');
	expect(await stored()).toBe('uk');
	// reachable and translated in pro mode too
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByRole('heading', { name: 'Генерація', exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Написати партитуру' })).toBeVisible();

	await language.selectOption('auto');
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Generation', exact: true })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'en');
	expect(await stored()).toBeNull();
	// the form is saved 300 ms after a change
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('yue2.settings.v1')))
		.toContain('"mode":"pro"');

	// the prerendered page is English and 'auto' too: check once the app has started, with the
	// Pro mode it restored
	await page.reload();
	await started(page);
	await expect(page.getByRole('heading', { name: 'Generation', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'en');
	await expect(language).toHaveValue('auto');
	expect(await stored()).toBeNull();
	expect(errors).toEqual([]);
});

test.describe('a Ukrainian browser', () => {
	test.use({ locale: 'uk-UA' });

	test('gets Ukrainian without choosing it', async ({ page }) => {
		await page.goto('/quick?mock');
		await started(page);
		await expect(page.getByRole('heading', { name: 'Ваша пісня' })).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
		await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('auto');
	});
});

test.describe('a Swedish browser', () => {
	test.use({ locale: 'sv-FI' });

	test('gets Swedish, and English when it picks English', async ({ page }) => {
		const language = page.getByRole('combobox', { name: 'Language' });
		await page.goto('/quick?mock');
		await started(page);
		await expect(page.getByRole('heading', { name: 'Din låt' })).toBeVisible();
		await language.selectOption('en');
		await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();

		// the prerendered page is English too: check once the app has started that English is
		// the choice, over a browser it still detects as Swedish
		await page.reload();
		await started(page);
		await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(language).toHaveValue('en');
		await expect(language.locator('option[value="auto"]')).toHaveText(/Svenska/);
	});
});
