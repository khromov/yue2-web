// The studio beside itself and beside Quick song. One song in two tabs: only one of them may change it;
// the other shows it, plays it, says why it is locked, and can take it over.
import { expect, test } from '@playwright/test';
import { errorsOf, inStrip, openStudio, saved } from './studio';

test('a song that is open in another tab can be looked at, and taken over', async ({
	page,
	context
}) => {
	const errors = errorsOf(page);
	await openStudio(page);
	await page.getByRole('textbox', { name: 'Name of the song' }).fill('Two tabs');
	await page.keyboard.press('Enter');
	await saved(page);

	const other = await context.newPage();
	errors.push(...errorsOf(other));
	await openStudio(other, page.url());
	const notice = other.getByText(
		'This song is open in another tab. Here you can only look and listen.'
	);
	await expect(notice).toBeVisible();
	await expect(other.getByRole('textbox', { name: 'Name of the song' })).toHaveValue('Two tabs');
	await expect(other.getByRole('textbox', { name: 'Name of the song' })).toHaveAttribute(
		'readonly'
	);
	await expect(other.getByRole('textbox', { name: 'Lyrics of Verse 1' })).toHaveAttribute(
		'readonly'
	);
	await expect(other.getByRole('button', { name: 'Make the song' })).toBeDisabled();
	for (const name of ['Delete Intro', 'Copy Intro behind itself'])
		await expect(other.getByRole('button', { name }).first()).toBeDisabled();
	// keys change nothing either
	await inStrip(other, /^Intro/).click();
	await other.keyboard.press('Delete');
	await expect(inStrip(other, /./)).toHaveCount(6);
	// but it plays
	await other.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(other.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
	await other.getByRole('button', { name: 'Stop', exact: true }).click();

	await other.getByRole('button', { name: 'Edit it here' }).click();
	await expect(notice).toHaveCount(0);
	await other.getByRole('button', { name: 'Delete Intro' }).first().click();
	await expect(inStrip(other, /./)).toHaveCount(5);
	await saved(other);

	// the first one is told, and can have it back, as it is by now
	await expect(page.getByText('Another tab has taken over this song.')).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Name of the song' })).toHaveAttribute('readonly');
	await page.getByRole('button', { name: 'Edit it here' }).click();
	await expect(inStrip(page, /./)).toHaveCount(5);
	await expect(other.getByText('Another tab has taken over this song.')).toBeVisible();
	expect(errors).toEqual([]);
});

test('two songs in two tabs are in nobody’s way', async ({ page, context }) => {
	await openStudio(page);
	const other = await context.newPage();
	await openStudio(other, page.url());
	await other.getByRole('button', { name: 'Songs' }).click();
	await other.getByRole('menuitem', { name: 'New song' }).click();
	await expect(other.getByRole('textbox', { name: 'Name of the song' })).toHaveValue('');
	await expect(other.getByText(/^This song is open in another tab/)).toHaveCount(0);
	expect(other.url()).not.toBe(page.url());
	await expect(page.getByRole('textbox', { name: 'Name of the song' })).toHaveValue('Nearly there');
	await expect(page.getByText(/taken over/)).toHaveCount(0);
});

test('a song goes on being made while Quick song is looked at', async ({ page }) => {
	test.setTimeout(120_000);
	const errors = errorsOf(page);
	await openStudio(page);
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
	await page.getByRole('link', { name: 'Quick song' }).click();
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	await page.getByRole('link', { name: 'The studio' }).click();
	await expect(inStrip(page, /^Verse 1, 8 bars$/)).toBeVisible({ timeout: 60_000 });
	await expect(page.getByRole('button', { name: 'Make the whole song again' })).toBeEnabled();
	expect(errors).toEqual([]);
});
