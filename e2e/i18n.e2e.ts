// The UI languages: the switch, its memory across reloads, the way back to automatic, and
// detection from the browser's languages.
import { expect, test } from '@playwright/test';

/** Flags any moment the page holds English UI text (it must not, when Swedish is stored). */
function watchForEnglish() {
	const w = window as unknown as { sawEnglish: boolean };
	w.sawEnglish = false;
	new MutationObserver(() => {
		if (document.body?.textContent?.includes('Your song')) w.sawEnglish = true;
	}).observe(document, { childList: true, subtree: true, characterData: true });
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
	await page.goto('/?mock');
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
	await expect(page.getByRole('heading', { name: 'Din låt' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'sv');
	await expect(language).toHaveValue('sv');
	// the stored language is there from the first render: no English on the way
	expect(await page.evaluate(() => (window as unknown as { sawEnglish: boolean }).sawEnglish)).toBe(
		false
	);

	await language.selectOption('uk');
	await expect(page.getByRole('heading', { name: 'Ваша пісня' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'uk');
	expect(await stored()).toBe('uk');
	// reachable and translated in pro mode too
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByRole('heading', { name: 'Генерація' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Написати партитуру' })).toBeVisible();

	await language.selectOption('auto');
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Generation' })).toBeVisible();
	await expect(html).toHaveAttribute('lang', 'en');
	expect(await stored()).toBeNull();

	await page.reload();
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	await expect(language).toHaveValue('auto');
	expect(errors).toEqual([]);
});

test.describe('a Ukrainian browser', () => {
	test.use({ locale: 'uk-UA' });

	test('gets Ukrainian without choosing it', async ({ page }) => {
		await page.goto('/?mock');
		await expect(page.getByRole('heading', { name: 'Ваша пісня' })).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
		await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('auto');
	});
});

test.describe('a Swedish browser', () => {
	test.use({ locale: 'sv-FI' });

	test('gets Swedish, and English when it picks English', async ({ page }) => {
		await page.goto('/?mock');
		await expect(page.getByRole('heading', { name: 'Din låt' })).toBeVisible();
		await page.getByRole('combobox', { name: 'Language' }).selectOption('en');
		await page.reload();
		await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	});
});
