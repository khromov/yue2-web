// A tag of the style that is asked for harder: said beside the field, and kept with the song.
import { expect, test } from '@playwright/test';
import { started } from './started';
import { errorsOf, openStudio, saved } from './studio';

test('a tag that is asked for harder is kept with the song', async ({ page }) => {
	const errors = errorsOf(page);
	await openStudio(page);
	await page.getByRole('button', { name: 'Ask for more of a tag' }).click();
	const tag = page.getByRole('radiogroup', { name: 'electric piano', exact: true });
	await expect(tag.getByRole('radio', { name: 'As usual' })).toBeChecked();
	await tag.getByText('More', { exact: true }).click();
	await page.keyboard.press('Escape');
	const said = page.getByRole('button', { name: 'more electric piano' });
	await expect(said).toBeVisible();
	await saved(page);

	await page.reload();
	await started(page);
	await said.click();
	await expect(tag.getByRole('radio', { name: 'More', exact: true })).toBeChecked();
	expect(errors).toEqual([]);
});
