// "Search for inspiration": the song list loads on demand, filters by language, and a song fills
// in the style, the lyrics and the length.
import { expect, test } from '@playwright/test';
import { started } from './started';

test('a song from the inspiration search fills in the form', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/quick?mock');
	await started(page);

	const search = page.getByRole('combobox', { name: 'Search for inspiration' });
	const filter = page.getByRole('combobox', { name: 'Sung in' });
	const list = page.getByRole('listbox', { name: 'Songs' });
	const songs = list.getByRole('option');
	// the count, the loading state and errors, announced as they change
	const status = page.getByRole('status').filter({ hasText: /song|load/i });
	const style = page.getByRole('combobox', { name: 'Style' });
	const lyrics = page.locator('#lyrics');

	// Focus opens the list: songs of every kind, before any typing
	await search.click();
	await expect(status).toHaveText(/^\d+ songs to start from/);
	await expect(songs.first()).toBeVisible();
	// The songs say who wrote them
	await expect(page.getByText('All of these songs were written by AI')).toBeVisible();

	// The language filter narrows the list
	await filter.selectOption({ label: 'Swedish' });
	await search.click();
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
	await expect(status).toHaveText(/^\d+ songs?$/);
	await expect(songs.first()).toBeVisible();
	await search.press('Enter');
	await expect(list).toBeHidden();
	await expect(style).not.toHaveValue(swedish);
	await expect(lyrics).toHaveValue(/\[Verse\]/);
	const metal = await style.inputValue();

	// The arrow keys highlight a song; Escape forgets it, so Enter on an empty search does nothing
	await search.press('ArrowDown');
	await expect(list).toBeVisible();
	await search.press('ArrowDown');
	await expect(songs.first()).toHaveAttribute('aria-selected', 'true');
	await expect(search).toHaveAttribute('aria-activedescendant', /-0$/);
	await search.press('Escape');
	await expect(list).toBeHidden();
	await search.press('ArrowDown');
	await expect(songs.first()).toHaveAttribute('aria-selected', 'false');
	await search.press('Enter');
	await expect(style).toHaveValue(metal);
	// …and Enter on a highlighted song takes it
	await search.press('ArrowDown');
	await search.press('ArrowDown');
	const second = (await songs.nth(1).locator('.title').innerText()).trim();
	await search.press('Enter');
	await expect(list).toBeHidden();
	await expect(style).not.toHaveValue(metal);
	expect(second).not.toBe('');

	// Nothing found says so; Escape closes the list
	await search.fill('zzqx');
	await expect(status).toHaveText(/No song matches/);
	await search.press('Escape');
	await expect(list).toBeHidden();

	expect(errors).toEqual([]);
});

test('the page loads the song list only once the search is used', async ({ page }) => {
	const chunks: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('/_app/immutable/')) chunks.push(r.url());
	});
	await page.goto('/quick?mock');
	await started(page);
	const before = chunks.length;
	await page.getByRole('combobox', { name: 'Search for inspiration' }).click();
	await expect(
		page.getByRole('listbox', { name: 'Songs' }).getByRole('option').first()
	).toBeVisible();
	// opening the search fetched at least one more chunk: the songs
	expect(chunks.length).toBeGreaterThan(before);
});
