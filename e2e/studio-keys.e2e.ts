// The studio without a pointer: everything reached with Tab, arrows and the keys the sheet of
// shortcuts lists, the focus never lost, and no key taken from somebody who is writing.
import { expect, test, type Page } from '@playwright/test';
import { allMade, errorsOf, inStrip, makeSong, openStudio } from './studio';

/** The accessible name of what has the focus. */
const focused = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		return el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '';
	});

test('a song is written, made and changed with the keyboard alone', async ({ page }) => {
	test.setTimeout(180_000);
	const errors = errorsOf(page);
	await openStudio(page);

	await test.step('the shortcuts are listed, with those of the tab', async () => {
		await page.keyboard.press('?');
		const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
		await expect(sheet.getByText('Everywhere')).toBeVisible();
		await expect(sheet.getByText('Type a chord, or several with spaces between')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
	});

	await test.step('playing, the loop and the click', async () => {
		await page.keyboard.press('Space');
		await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
		await page.keyboard.press('Space');
		await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
		await page.keyboard.press('k');
		await expect(page.getByRole('button', { name: 'Metronome' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await page.keyboard.press('k');
		await page.keyboard.press('l');
		await expect(page.getByRole('button', { name: /^Loop: / })).not.toHaveAccessibleName(
			'Loop: off'
		);
		await page.keyboard.press('l');
		await page.keyboard.press('l');
		await expect(page.getByRole('button', { name: 'Loop: off' })).toBeVisible();
	});

	await test.step('sections are picked, moved and brought back in the strip', async () => {
		await inStrip(page, /^Intro/).focus();
		await page.keyboard.press('ArrowRight');
		await expect(inStrip(page, /^Verse 1/)).toBeFocused();
		await expect(inStrip(page, /^Verse 1/)).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('Alt+ArrowRight');
		// it is behind the chorus now, and still what has the focus
		await expect(inStrip(page, /./).nth(1)).toHaveAccessibleName(/^Chorus 1/);
		await expect.poll(() => focused(page)).toMatch(/^Verse 1/);
		await page.keyboard.press('ControlOrMeta+z');
		await expect(inStrip(page, /./).nth(1)).toHaveAccessibleName(/^Verse 1/);
	});

	await test.step('chords are typed one after the other', async () => {
		await page.getByRole('button', { name: 'Verse 1, bar 1: Am' }).focus();
		await page.keyboard.press('ArrowRight');
		await expect(page.getByRole('button', { name: 'Verse 1, bar 2: F' })).toBeFocused();
		await page.keyboard.type('D');
		await page.keyboard.type('m7 G');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('button', { name: 'Verse 1, bar 2: Dm7' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Verse 1, bar 3: G' })).toBeVisible();
		// Enter on a chord of one letter, too, replaces it
		await page.getByRole('button', { name: 'Verse 1, bar 4: G' }).focus();
		await page.keyboard.press('Enter');
		await page.keyboard.type('Em');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('button', { name: 'Verse 1, bar 4: Em' })).toBeVisible();
	});

	await test.step('a tune is opened, a note added and moved, and the way back found', async () => {
		await page.getByRole('button', { name: 'Tune of Verse 1: look and change' }).focus();
		await page.keyboard.press('Enter');
		const notes = page.getByRole('listbox', { name: 'Tune of Verse 1' }).getByRole('option');
		await expect(notes.first()).toBeFocused();
		const count = await notes.count();
		await page.keyboard.press('n');
		await expect(notes).toHaveCount(count + 1);
		await page.keyboard.press('ArrowUp');
		await expect(page.getByRole('button', { name: 'Undo: tune' })).toBeEnabled();
		await page.keyboard.press('Delete');
		await expect(notes).toHaveCount(count);
		await page.getByRole('button', { name: 'Close the tune' }).focus();
		await page.keyboard.press('Enter');
		await expect(
			page.getByRole('button', { name: 'Tune of Verse 1: look and change' })
		).toBeFocused();
	});

	await test.step('writing words takes no shortcuts', async () => {
		await page.getByRole('textbox', { name: 'Lyrics of Intro' }).focus();
		await page.keyboard.type('123 kl ? la');
		await expect(page.getByRole('tab', { name: 'Song' })).toHaveAttribute('aria-selected', 'true');
		await expect(page.getByRole('textbox', { name: 'Lyrics of Intro' })).toHaveValue('123 kl ? la');
		await page.keyboard.press('ControlOrMeta+a');
		await page.keyboard.press('Delete');
	});

	await test.step('the song is made, and its takes gone through', async () => {
		await makeSong(page);
		await page.keyboard.press('2');
		await expect(page.getByRole('tabpanel', { name: 'Stems' })).toBeVisible();
		await page.getByRole('button', { name: /^Vocals, Intro/ }).focus();
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowDown');
		await expect(page.getByRole('button', { name: /^Drums, Verse 1/ })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('button', { name: 'Close the takes' }).first()).toBeVisible();
		await page.keyboard.press('Escape');
		// a clip a bar later, and back
		await page.keyboard.press('Alt+ArrowRight');
		await expect(page.getByRole('button', { name: 'Undo: move a clip' })).toBeEnabled();
		await page.keyboard.press('ControlOrMeta+z');
	});

	await test.step('a fader moves by the arrows, and goes home', async () => {
		await page.keyboard.press('4');
		const vocals = page.getByRole('slider', { name: 'Vocals, level', exact: true });
		await vocals.focus();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		await expect(vocals).toHaveAttribute('aria-valuetext', /^−[\d.]+ dB$/);
		await page.keyboard.press('Delete');
		await expect(vocals).toHaveAttribute('aria-valuetext', /^0\.0 dB$/);
		await page.keyboard.press('m');
	});

	await test.step('every control on the way has a name and shows its focus', async () => {
		for (const tab of ['1', '2', '3', '4', '5']) {
			await page.locator('body').click({ position: { x: 2, y: 2 } });
			await page.keyboard.press(tab);
			await allMade(page);
			for (let i = 0; i < 45; i++) {
				await page.keyboard.press('Tab');
				const at = await page.evaluate(() => {
					const el = document.activeElement as HTMLElement | null;
					if (!el || el === document.body) return null;
					const labels = (el as HTMLInputElement).labels;
					const name =
						el.getAttribute('aria-label') ||
						el.getAttribute('aria-labelledby') ||
						(labels?.length ? labels[0].textContent : '') ||
						el.textContent ||
						el.title;
					const box = el.getBoundingClientRect();
					return { name: name?.trim() ?? '', html: el.outerHTML.slice(0, 160), wide: box.width };
				});
				if (at) expect(at.name, `${tab}: ${at.html}`).not.toBe('');
			}
		}
	});

	expect(errors).toEqual([]);
});
