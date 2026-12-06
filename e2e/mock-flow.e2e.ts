// The whole UI flow against the mock engine (no GPU, no model download beyond the tokenizer).
import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('simple mode makes a song, pro mode edits the chords and makes another', async ({ page }) => {
	test.setTimeout(180_000);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));

	await page.goto('/?mock');
	await expect(page.getByRole('radio', { name: 'Mock' })).toBeChecked();

	// Simple mode: style + lyrics → a take
	await page.getByRole('radio', { name: 'Simple' }).click();
	await page.getByLabel('Style').fill('English, pop, female vocal, piano, 100 BPM');
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	const takes = page.locator('article.take');
	await expect(takes).toHaveCount(1);
	await expect(takes.first().locator('audio')).toHaveAttribute('src', /^blob:/);

	// Pro mode: write the score, change a chord everywhere, make the song from it
	await page.getByRole('radio', { name: 'Pro' }).click();
	await page.getByRole('button', { name: /Write (the|a new) score/ }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 60_000 });
	const em = page.locator('button.chord', { hasText: 'Em' });
	await expect(em).toBeVisible();
	await em.click();
	const input = page.getByLabel('Replace chord Em');
	await input.fill('Em7');
	await input.press('Enter');
	await expect(page.locator('button.chord', { hasText: 'Em7' })).toBeVisible();
	await expect(page.locator('.chip', { hasText: 'edited' })).toBeVisible();

	await page.getByRole('button', { name: 'Make the song from this score' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	await expect(takes).toHaveCount(2);
	await takes.first().getByText('Details').click();
	await expect(takes.first().locator('pre.score')).toContainText('"Em7"');

	// Same music, new sound seed
	await takes.first().getByRole('button', { name: 'New take' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	await expect(takes).toHaveCount(3);
	await expect(takes.first()).toContainText('new take of');

	// Takes survive a reload
	await page.reload();
	await expect(page.locator('article.take')).toHaveCount(3);
	expect(errors).toEqual([]);
});
