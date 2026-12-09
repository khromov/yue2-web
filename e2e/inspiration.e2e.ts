// "Search for inspiration": the song list loads on demand, filters by language, and a song fills
// in the style, the lyrics and the length.
import { expect, test } from '@playwright/test';
import { started } from './started';

test('a song from the inspiration search fills in the form', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/?mock');
	await started(page);

	const search = page.getByRole('combobox', { name: 'Search for inspiration' });
	const filter = page.getByRole('combobox', { name: 'Sung in' });
	const list = page.getByRole('listbox', { name: 'Songs' });
	const songs = list.getByRole('option');
	const style = page.getByRole('combobox', { name: 'Style' });
	const lyrics = page.locator('#lyrics');

	// Focus opens the list: songs of every kind, before any typing
	await search.click();
	await expect(list).toContainText(/\d+ songs to start from/);
	await expect(songs.first()).toBeVisible();
	// The songs say who wrote them
	await expect(page.getByText('All of these songs were written by AI')).toBeVisible();

	// The language filter narrows the list and hands the focus back to the search
	await filter.selectOption({ label: 'Swedish' });
	await expect(search).toBeFocused();
	await expect(songs.first()).toContainText('Swedish');
	expect(await songs.allInnerTexts()).not.toContainEqual(expect.stringMatching(/English/));

	await songs.first().click();
	await expect(list).toBeHidden();
	await expect(style).toHaveValue(/^Swedish, /);
	await expect(lyrics).toHaveValue(/\[Chorus\]/);
	const swedish = await style.inputValue();

	// Typed words search, and Enter takes the best match
	await filter.selectOption({ label: 'All languages' });
	await search.fill('metal');
	await expect(list.getByRole('presentation').first()).toHaveText(/^\d+ songs?$/);
	await expect(songs.first()).toBeVisible();
	await search.press('Enter');
	await expect(list).toBeHidden();
	await expect(style).not.toHaveValue(swedish);
	await expect(lyrics).toHaveValue(/\[Verse\]/);

	// Nothing found says so; Escape closes the list
	await search.fill('zzqx');
	await expect(list).toContainText('No song matches');
	await search.press('Escape');
	await expect(list).toBeHidden();

	expect(errors).toEqual([]);
});
