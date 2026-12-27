// The chords of a section under the pointer: a double click types on the place it hits, and only there.
import { expect, test } from '@playwright/test';
import { errorsOf, openStudio } from './studio';

test('a double click between the lines does nothing, and in what is typed keeps it', async ({
	page
}) => {
	// narrow enough for a section of eight bars to take two lines
	await page.setViewportSize({ width: 1024, height: 900 });
	const errors = errorsOf(page);
	await openStudio(page);
	const field = page.getByRole('group', { name: /^Chords of/ }).getByRole('textbox');
	const row = page.getByRole('group', { name: 'Chords of Verse 1' });
	await row.scrollIntoViewIfNeeded();
	const gap = await row.evaluate((el) => {
		const [first, second] = [...el.children].map((line) => line.getBoundingClientRect());
		const at = { x: first.left + 40, y: (first.bottom + second.top) / 2 };
		return document.elementFromPoint(at.x, at.y) === el ? at : null;
	});
	expect(gap).not.toBeNull();
	await page.mouse.dblclick(gap!.x, gap!.y);
	expect(errors).toEqual([]);
	await expect(field).toHaveCount(0);

	await row.getByRole('button', { name: /^Verse 1, bar 2/ }).dblclick();
	await field.fill('Am7 G');
	await field.dblclick();
	await expect(field).toHaveValue('Am7 G');
	expect(errors).toEqual([]);
});
