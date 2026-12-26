import { expect, test } from '@playwright/test';
import { started } from './started';

// Pro settings → Reset all settings: every yue2.* key in localStorage goes (the form, the mode,
// the language, a model mirror), the page reloads with the defaults, and takes stay.
test('Reset all settings restores the defaults', async ({ page }) => {
	const stored = () => page.evaluate(() => localStorage.getItem('yue2.settings.v1') ?? '');
	const lyrics = page.getByRole('textbox', { name: 'Lyrics' });
	const length = page.getByRole('slider', { name: 'Length, at most' });
	await page.goto('/quick?mock');
	await started(page);
	await lyrics.fill('[Verse]\nWords of my own');
	await length.focus();
	await length.press('Home');
	await expect(length).toHaveValue('10');
	await page.getByRole('radio', { name: 'Pro' }).click();
	await page.getByLabel(/Faster GPU kernels/).uncheck();
	await page.evaluate(() => {
		localStorage.setItem('yue2.locale', 'en');
		localStorage.setItem('yue2.modelBase', 'http://localhost:9');
	});
	// the form is saved 300 ms after a change
	await expect.poll(stored).toContain('"fast":false');
	expect(await stored()).toContain('Words of my own');

	page.once('dialog', (d) => d.accept());
	await Promise.all([
		page.waitForEvent('load'),
		page.getByRole('button', { name: 'Reset all settings' }).click()
	]);
	await started(page);

	// defaults again: simple mode, the example lyrics and length (a browser that restores form
	// values on a reload, as Firefox does, must not bring the old ones back), fast mode on, no
	// language override or model mirror
	await expect(page.getByRole('radio', { name: 'Simple' })).toBeChecked();
	await expect(lyrics).toHaveValue(/^\[Verse\]\nI left the lamp burning/);
	await expect(length).toHaveValue('30');
	await expect(page.locator('output[for="duration"]')).toHaveText('0:30');
	expect(await page.evaluate(() => localStorage.getItem('yue2.locale'))).toBeNull();
	expect(await page.evaluate(() => localStorage.getItem('yue2.modelBase'))).toBeNull();
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByLabel(/Faster GPU kernels/)).toBeChecked();
	// and the old values are not saved again: only what differs from the defaults is, the Pro
	// mode just picked (the stand-in engine of ?mock is never saved), nothing of the song form
	await expect.poll(stored).toContain('"mode":"pro"');
	expect(JSON.parse(await stored())).toEqual({ mode: 'pro' });
});

test('Reset all settings asks first, and does nothing when declined', async ({ page }) => {
	await page.goto('/quick?mock');
	await started(page);
	await page.getByRole('radio', { name: 'Pro' }).click();
	await page.getByLabel(/Faster GPU kernels/).uncheck();
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('yue2.settings.v1') ?? ''))
		.toContain('"fast":false');

	page.once('dialog', (d) => d.dismiss());
	await page.getByRole('button', { name: 'Reset all settings' }).click();
	await expect(page.getByLabel(/Faster GPU kernels/)).not.toBeChecked();
	expect(await page.evaluate(() => localStorage.getItem('yue2.settings.v1'))).toContain(
		'"fast":false'
	);
});
