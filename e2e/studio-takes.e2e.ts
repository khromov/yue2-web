// Takes that are there and not in the song yet: every place names the section they are for, and what is
// only listened to says so, on whichever tab.
import { expect, test } from '@playwright/test';
import { allMade, errorsOf, goTo, inStrip, makeSong, openStudio } from './studio';

test('the panel of Stems is about the section that is pressed in the strip', async ({ page }) => {
	test.setTimeout(120_000);
	const errors = errorsOf(page);
	await openStudio(page);
	await makeSong(page);
	await goTo(page, 'Stems');
	await page.getByRole('button', { name: /^Vocals, Verse 1 · take 1 of 1/ }).click();
	const panel = page.getByRole('complementary');
	await expect(panel.getByRole('heading', { name: 'Verse 1', exact: true })).toBeVisible();

	await inStrip(page, /^Chorus 1/).click();
	await expect(panel.getByRole('heading', { name: 'Chorus 1', exact: true })).toBeVisible();
	await panel.getByRole('button', { name: /^Make \d takes?$/ }).click();
	await expect(page.getByText(/^Vocals, Chorus 1: .* The old one still plays\.$/)).toBeVisible({
		timeout: 90_000
	});
	await expect(page.getByRole('button', { name: /^Vocals, Chorus 1 · take 1 of/ })).toBeVisible();
	await expect(page.getByRole('button', { name: /^Vocals, Verse 1 · take 1 of 1/ })).toBeVisible();
	expect(errors).toEqual([]);
});

test('a take that is only listened to says so on the Song tab, and can be used from there', async ({
	page
}) => {
	test.setTimeout(120_000);
	const errors = errorsOf(page);
	await openStudio(page);
	await makeSong(page);
	await inStrip(page, /^Verse 1/).click();
	await page.getByRole('button', { name: 'Make Verse 1 again' }).click();
	await expect(page.getByText(/^Verse 1: .* The old one still plays\./)).toBeVisible({
		timeout: 90_000
	});
	await allMade(page);
	await page.getByRole('button', { name: 'Listen', exact: true }).click();
	const bar = page.getByRole('region', { name: 'What you hear' });
	await expect(bar.getByText(/Not in the song yet/)).toBeVisible();
	await bar.getByRole('button', { name: 'Use it' }).click();
	await expect(bar.getByText(/^It is in the song/)).toBeVisible();
	await bar.getByRole('button', { name: 'Stop' }).click();
	await expect(bar).toHaveCount(0);
	expect(errors).toEqual([]);
});
