// A first run downloads the models: until they are all cached, the dock says so above the button
// (src/lib/ui/first-run.ts). The stand-in engine downloads the tokenizer only.
import { expect, test } from '@playwright/test';
import { started } from './started';

test('the dock says the first song takes a while, until the models are downloaded', async ({
	page
}) => {
	test.setTimeout(180_000);
	await page.goto('/quick?mock');
	await started(page);
	const dock = page.locator('.dock');
	const note = page.getByText('The first song takes a while: the model downloads first');
	await expect(dock).toHaveAttribute('data-downloads-first', 'true');
	await expect(note).toBeVisible();

	// not while the song is made, nor after
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(note).toBeHidden();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	await expect(dock).toHaveAttribute('data-downloads-first', 'false');
	await expect(note).toBeHidden();

	// nor on the next visit
	await page.reload();
	await started(page);
	await expect(dock).toHaveAttribute('data-downloads-first', 'false');
	await expect(note).toBeHidden();

	// Storage → Delete all: the next song downloads again
	await page.getByRole('button', { name: 'Storage' }).click();
	page.once('dialog', (d) => d.accept());
	await page.getByRole('button', { name: 'Delete all' }).click();
	await page.getByRole('button', { name: 'Close' }).click();
	await expect(dock).toHaveAttribute('data-downloads-first', 'true');
	await expect(note).toBeVisible();
});
