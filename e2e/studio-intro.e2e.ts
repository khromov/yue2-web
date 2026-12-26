// The introduction: over the studio at a first visit, turned with its keys, the dots and the arrows, and
// gone for good once it is closed; there again for who asks. Every other test of the studio goes past
// it (pastIntro() in studio.ts).
import { expect, test, type Page } from '@playwright/test';
import { started } from './started';
import { errorsOf } from './studio';

const intro = (page: Page) => page.getByRole('dialog', { name: 'Introduction to the studio' });
const heading = (page: Page, name: string) => intro(page).getByRole('heading', { name });
const sections = (page: Page) => page.getByRole('listbox', { name: 'Sections of the song' });
const playing = (page: Page) =>
	page.getByRole('banner').getByRole('button', { name: 'Stop', exact: true });

const TITLES = [
	'Make a song of your own',
	'Start with chords and words',
	'A band plays and sings it',
	'Change only what you want',
	'Hum it and hear it played',
	'Mix it and take it with you'
];

async function firstVisit(page: Page, url = './?mock') {
	await page.goto(url);
	await started(page);
}

test('a first visit is shown around and ends with the sketch playing; never again after that', async ({
	page
}) => {
	const errors = errorsOf(page);
	await firstVisit(page);
	await expect(intro(page)).toBeVisible();
	// the studio is there behind it
	await expect(page.locator('main')).toBeVisible();
	await expect(intro(page).getByRole('button', { name: 'Back' })).toBeHidden();

	for (const [i, title] of TITLES.entries()) {
		await expect(heading(page, title)).toBeVisible();
		await expect(intro(page).getByRole('heading')).toHaveCount(1);
		const dot = intro(page).getByRole('button', { name: `Step ${i + 1} of 6: ${title}` });
		await expect(dot).toHaveAttribute('aria-current', 'step');
		// what a screen reader is told of a step that comes
		if (i)
			await expect(intro(page).getByRole('status')).toContainText(`Step ${i + 1} of 6: ${title}.`);
		if (i < 5) await intro(page).getByRole('button', { name: 'Next' }).click();
	}
	await intro(page).getByRole('button', { name: 'Play the sketch' }).click();
	await expect(intro(page)).toHaveCount(0);
	await expect(playing(page)).toBeVisible();
	await page.keyboard.press('Space');
	await expect(playing(page)).toHaveCount(0);

	await page.reload();
	await started(page);
	await expect(sections(page)).toBeVisible();
	await page.waitForTimeout(700);
	await expect(intro(page)).toHaveCount(0);
	expect(errors).toEqual([]);
});

test('keys turn it, none of them reaches the studio, and Escape closes it', async ({ page }) => {
	const errors = errorsOf(page);
	await firstVisit(page);
	await expect(intro(page)).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await expect(heading(page, TITLES[2])).toBeVisible();
	await page.keyboard.press('ArrowLeft');
	await expect(heading(page, TITLES[1])).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(heading(page, TITLES[2])).toBeVisible();

	// a tab, the metronome, the loop: they are the studio's
	for (const key of ['2', 'k', 'l', '?']) await page.keyboard.press(key);
	await expect(page.locator('#studio-tab-song')).toHaveAttribute('aria-selected', 'true');
	await expect(page.getByRole('dialog')).toHaveCount(1);
	// the focus goes round inside
	for (let i = 0; i < 12; i++) {
		await page.keyboard.press('Tab');
		const outside = await page.evaluate(() => {
			const at = document.activeElement!;
			return at !== document.body && !at.closest('dialog');
		});
		expect(outside).toBe(false);
	}

	await page.keyboard.press('Escape');
	await expect(intro(page)).toHaveCount(0);
	// and now the keys are the studio's
	await page.keyboard.press('2');
	await expect(page.getByRole('tab', { name: 'Stems' })).toHaveAttribute('aria-selected', 'true');
	expect(errors).toEqual([]);
});

test('skipped, it is found again beside the shortcuts, and the focus goes back there', async ({
	page
}) => {
	const errors = errorsOf(page);
	await firstVisit(page);
	await intro(page).getByRole('button', { name: 'Skip' }).click();
	await expect(intro(page)).toHaveCount(0);

	const help = page.getByRole('button', { name: 'Keyboard shortcuts' });
	await help.click();
	await page.getByRole('button', { name: 'Show the introduction' }).click();
	await expect(heading(page, TITLES[0])).toBeVisible();
	await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(intro(page)).toHaveCount(0);
	await expect(help).toBeFocused();
	expect(errors).toEqual([]);
});

test('its chords can be heard, and stop when the step is left', async ({ page }) => {
	const errors = errorsOf(page);
	await firstVisit(page);
	await expect(intro(page)).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await intro(page).getByRole('button', { name: 'Hear these chords' }).click();
	await expect(intro(page).getByRole('button', { name: 'Stop' })).toBeVisible();
	// the keys of the picture are lit in turn
	await expect(intro(page).locator('.key.sounds')).toHaveText('Am');
	await expect(intro(page).locator('.key.sounds')).toHaveText('F', { timeout: 10_000 });
	const hear = intro(page).locator('.hear');
	const wide = (await hear.boundingBox())!.width;
	await page.keyboard.press('ArrowRight');
	await expect(intro(page).locator('.key.sounds')).toHaveCount(0);
	await page.keyboard.press('ArrowLeft');
	await expect(intro(page).getByRole('button', { name: 'Hear these chords' })).toBeVisible();
	// what it says changes, its size doesn't
	expect((await hear.boundingBox())!.width).toBe(wide);
	expect(errors).toEqual([]);
});

test('it stays away from a second tab, a link to a song and a narrow window', async ({
	page,
	context
}) => {
	await firstVisit(page);
	await expect(intro(page)).toBeVisible();
	const other = await context.newPage();
	await firstVisit(other);
	await expect(sections(other)).toBeVisible();
	await other.waitForTimeout(700);
	await expect(intro(other)).toHaveCount(0);
	await other.close();

	// it was never closed: the next visit would have it, but not over what a link names
	await firstVisit(page, './?mock&project=gone');
	await expect(sections(page)).toBeVisible();
	await page.waitForTimeout(700);
	await expect(intro(page)).toHaveCount(0);

	await page.setViewportSize({ width: 390, height: 844 });
	await firstVisit(page);
	await expect(page.getByRole('heading', { level: 1, name: 'Nearly there' })).toBeVisible();
	await page.waitForTimeout(700);
	await expect(intro(page)).toHaveCount(0);
	// where there is an editor to be shown, it comes
	await page.setViewportSize({ width: 1100, height: 800 });
	await expect(intro(page)).toBeVisible();
});

test('where no song can be made it says so first, and sends nobody to try', async ({ page }) => {
	await page.addInitScript(() => delete (Navigator.prototype as { gpu?: unknown }).gpu);
	await firstVisit(page, './');
	await expect(intro(page)).toContainText('This browser can’t make songs');
	for (let step = 1; step < 6; step++) {
		await page.keyboard.press('ArrowRight');
		await expect(heading(page, TITLES[step])).toBeVisible();
		await expect(intro(page).locator('section.on')).not.toContainText('downloaded');
	}
	await expect(intro(page).locator('section.on')).toContainText('change what you like');
	await expect(intro(page).locator('section.on')).not.toContainText('Make the song');
});

for (const [locale, name, next, done] of [
	['en-US', 'Introduction to the studio', 'Next', 'Open the studio'],
	['sv-SE', 'Introduktion till studion', 'Nästa', 'Till studion'],
	['uk-UA', 'Знайомство зі студією', 'Далі', 'До студії']
] as const) {
	test.describe(`in a ${locale} browser`, () => {
		test.use({ locale, viewport: { width: 1024, height: 700 } });

		test('it speaks the language, fits, and keeps its size from step to step', async ({ page }) => {
			await firstVisit(page);
			const dialog = page.getByRole('dialog', { name });
			// it has come to rest
			await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
			const first = await dialog.boundingBox();
			expect(first!.y).toBeGreaterThanOrEqual(0);
			expect(first!.y + first!.height).toBeLessThanOrEqual(700);
			for (let step = 1; step <= 6; step++) {
				expect(await dialog.boundingBox()).toEqual(first);
				const cut = await dialog.evaluate((d) =>
					[d, ...d.querySelectorAll<HTMLElement>('section, button')]
						.filter(
							(el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
						)
						.map((el) => el.textContent.trim().slice(0, 40))
				);
				expect(cut).toEqual([]);
				if (step < 6) await dialog.getByRole('button', { name: next }).click();
			}
			await dialog.getByRole('button', { name: done }).click();
			await expect(dialog).toHaveCount(0);
		});
	});
}

test.describe('for who wants less motion', () => {
	test.use({ contextOptions: { reducedMotion: 'reduce' } });

	test('every picture is whole at once and stands still', async ({ page }) => {
		await firstVisit(page);
		await expect(intro(page)).toBeVisible();
		const picture = () =>
			intro(page)
				.locator('canvas')
				.evaluate((c: HTMLCanvasElement) => c.toDataURL());
		const seen = new Set<string>();
		for (let step = 1; step <= 6; step++) {
			const now = await picture();
			await page.waitForTimeout(250);
			expect(await picture()).toBe(now);
			seen.add(now);
			await page.keyboard.press('ArrowRight');
		}
		expect(seen.size).toBe(6);
	});
});
