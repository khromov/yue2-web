// The studio on a phone: the song can be heard and Quick song is one press away; and in a window
// that is made wide again it is the editor.
import { expect, test } from '@playwright/test';
import { started } from './started';
import { errorsOf, pastIntro } from './studio';

test.use({ viewport: { width: 390, height: 844 } });

test('a narrow window plays the song and leads to Quick song', async ({ page }) => {
	const errors = errorsOf(page);
	await pastIntro(page);
	await page.goto('./?mock');
	await started(page);
	await expect(page.getByRole('heading', { level: 1, name: 'Nearly there' })).toBeVisible();
	await expect(page.getByRole('tab')).toHaveCount(0);
	// nothing is wider than the screen
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
	await page.getByRole('button', { name: /^Chorus 1/ }).click();
	await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
	await expect.poll(() => page.getByRole('timer').textContent()).not.toMatch(/0\s*:\s*00/);
	await page.getByRole('button', { name: 'Stop' }).click();

	// turned or made wider, it is the editor, with the song that was shown
	await page.setViewportSize({ width: 1100, height: 800 });
	await expect(page.getByRole('tab', { name: 'Stems' })).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Name of the song' })).toHaveValue('Nearly there');
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole('link', { name: 'Open Quick song' }).click();
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	expect(new URL(page.url()).search).toBe('?mock');
	expect(errors).toEqual([]);
});
