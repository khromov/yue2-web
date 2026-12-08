import { expect, test } from '@playwright/test';
import { started } from './started';

// Pro settings → Reset all settings: every yue2.* key in localStorage goes (the form, the mode,
// the language, a model mirror), the page reloads with the defaults, and takes stay.
test('Reset all settings restores the defaults', async ({ page }) => {
	await page.goto('/?mock');
	await started(page);
	await page.getByRole('radio', { name: 'Pro' }).click();
	await page.getByLabel(/Faster GPU kernels/).uncheck();
	await page.evaluate(() => {
		localStorage.setItem('yue2.locale', 'en');
		localStorage.setItem('yue2.modelBase', 'http://localhost:9');
	});
	// the form is saved 300 ms after a change
	await expect
		.poll(() => page.evaluate(() => localStorage.getItem('yue2.settings.v1') ?? ''))
		.toContain('"fast":false');

	page.once('dialog', (d) => d.accept());
	await Promise.all([
		page.waitForEvent('load'),
		page.getByRole('button', { name: 'Reset all settings' }).click()
	]);
	await started(page);

	// defaults again: simple mode, fast mode on, no language override or model mirror
	await expect(page.getByRole('radio', { name: 'Simple' })).toBeChecked();
	expect(await page.evaluate(() => localStorage.getItem('yue2.locale'))).toBeNull();
	expect(await page.evaluate(() => localStorage.getItem('yue2.modelBase'))).toBeNull();
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByLabel(/Faster GPU kernels/)).toBeChecked();
});

test('Reset all settings asks first, and does nothing when declined', async ({ page }) => {
	await page.goto('/?mock');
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
