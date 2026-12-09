// The whole UI flow against the mock engine (no GPU, no model download beyond the tokenizer).
import { expect, test } from '@playwright/test';
import { started } from './started';

test.describe.configure({ mode: 'serial' });

test('simple mode makes a song, pro mode edits the chords and makes another', async ({ page }) => {
	test.setTimeout(180_000);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));

	await page.goto('/?mock');
	await started(page);
	// The engine picker is Pro mode's: ?mock picks the stand-in engine there
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByRole('radio', { name: 'Mock' })).toBeChecked();

	// Simple mode: style + lyrics → a take
	await page.getByRole('radio', { name: 'Simple' }).click();
	// The model section in plain words: no engine, files or sizes, the licence in what it means
	const model = page.getByRole('region', { name: 'Model' });
	await expect(model.getByRole('radio', { name: /^Better/ })).toBeChecked();
	await expect(model.getByRole('radio', { name: /^Faster/ })).not.toBeChecked();
	await expect(model.getByText('Non-commercial use only')).toHaveCount(2);
	await expect(model.getByRole('radio', { name: 'Mock' })).toHaveCount(0);
	await expect(model.getByLabel('Weights')).toHaveCount(0);
	await expect(model).not.toContainText(/4\.6B|3\.6B|layers|CC BY/);
	// Style autocomplete from the training vocabulary
	const style = page.getByRole('combobox', { name: 'Style' });
	await style.fill('');
	await style.pressSequentially('English, pop, female vocal, pia');
	await expect(page.getByRole('option', { name: /^piano Instruments/ })).toBeVisible({
		timeout: 30_000
	});
	await style.press('ArrowDown');
	await style.press('Enter');
	await expect(style).toHaveValue('English, pop, female vocal, piano, ');
	await expect(page.locator('.known .chip.ok', { hasText: 'piano' })).toBeVisible();
	// A tag of your own stays as typed, even when it has near matches
	await style.pressSequentially('dark folk');
	await style.press('Enter');
	await expect(style).toHaveValue('English, pop, female vocal, piano, dark folk');
	await expect(page.locator('.known .chip.unknown', { hasText: 'dark folk' })).toBeVisible();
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

test('a cleared sampling field stops the run with a message, before anything runs', async ({
	page
}) => {
	await page.goto('/?mock');
	await started(page);
	await page.getByRole('radio', { name: 'Pro' }).click();
	await page.locator('summary', { hasText: 'Sampling' }).click();
	// an emptied number field binds null, which the bounds once took for 0
	await page.getByLabel('Music tokens Temperature').fill('');
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
	await expect(page.getByText('Music token sampling is outside the protocol bounds')).toBeVisible();
	await expect(page.locator('article.take')).toHaveCount(0);
	// refused before it began: trying the same request again cannot help
	await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('a run that fails under way marks the stage it stopped at, and can be tried again', async ({
	page
}) => {
	test.setTimeout(180_000);
	// the tokenizer download fails until let through (the engine worker fetches it)
	let fail = true;
	await page
		.context()
		.route('**/qwen.tiktoken', (route) => (fail ? route.abort() : route.fallback()));
	await page.goto('/?mock');
	await started(page);
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByRole('radio', { name: 'Mock' })).toBeChecked();
	await page.getByRole('radio', { name: 'Simple' }).click();
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible({
		timeout: 60_000
	});
	const panel = page.getByRole('region', { name: 'Progress' });
	await expect(panel.locator('.stages li.failed')).toHaveCount(1);
	await expect(panel.locator('.stages li.active')).toHaveCount(0);

	fail = false;
	await panel.getByRole('button', { name: 'Try again' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	await expect(page.locator('article.take')).toHaveCount(1);
	await expect(panel.locator('.stages li.failed')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});
