// A recording made just as the browser's storage is full: nothing of it is lost, and the page says so
// until it is stored or given up.
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { goTo, humming, openStudio } from './studio';

test.use({ launchOptions: { args: humming() }, permissions: ['microphone'] });

test('a recording there is no room for is kept, and stored once there is', async ({ page }) => {
	test.setTimeout(60_000);
	await page.addInitScript(() => {
		const files = FileSystemWritableFileStream.prototype;
		type Write = typeof files.write;
		const write = Object.getOwnPropertyDescriptor(files, 'write')!.value as Write;
		files.write = function (data) {
			return document.documentElement.dataset.full
				? Promise.reject(new DOMException('', 'QuotaExceededError'))
				: write.call(this, data);
		};
	});
	const full = (is: boolean) =>
		page.evaluate((is) => {
			if (is) document.documentElement.dataset.full = '1';
			else delete document.documentElement.dataset.full;
		}, is);
	const record = async () => {
		await page.keyboard.press('r');
		await expect(page.getByText('What you have sung so far is kept.')).toBeVisible();
		await page.waitForTimeout(1000);
		await page.getByRole('button', { name: 'Stop and keep' }).click();
	};
	const line = page.getByRole('alert').filter({ hasText: 'What you recorded isn’t in the song' });

	await openStudio(page);
	await goTo(page, 'Record');
	await page.getByRole('button', { name: 'Record', exact: true }).click();
	await expect(page.getByText(/^The microphone is on/)).toBeVisible();
	await full(true);
	await record();
	await expect(line).toContainText('There is no room left');
	// nothing else says the same again
	await expect(page.getByText('There is no room left')).toHaveCount(1);
	await expect(page.getByText(/^Your last recording isn’t stored yet/)).toBeVisible();

	const coming = page.waitForEvent('download');
	await line.getByRole('button', { name: 'Save as a file' }).click();
	const file = await coming;
	expect(file.suggestedFilename()).toMatch(/, recording\.wav$/);
	expect((await readFile(await file.path())).length).toBeGreaterThan(3 * 48000);

	// on another tab as well, and it is tried again from there
	await goTo(page, 'Stems');
	await full(false);
	await line.getByRole('button', { name: 'Try again' }).click();
	await expect(line).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Undo: use of the recording' })).toBeEnabled();

	// one more, given up
	await goTo(page, 'Record');
	await full(true);
	await record();
	await line.getByRole('button', { name: 'Throw away' }).click();
	const question = page.getByRole('dialog', { name: 'Throw this recording away?' });
	await question.getByRole('button', { name: 'Throw away' }).click();
	await expect(line).toHaveCount(0);
});
