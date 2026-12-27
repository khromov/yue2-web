// Files on their way into the studio, and songs as files: dropped on any tab, refused with a word when
// they are none, saved whole, and deleted after a question.
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { clicks, drop, errorsOf, goTo, inStrip, midiFile, openStudio, pick, saved } from './studio';

test('files are taken wherever they are dropped, and what is none is told', async ({ page }) => {
	test.setTimeout(90_000);
	const errors = errorsOf(page);
	await openStudio(page);
	const panel = page.getByRole('tabpanel');

	// on the first tab, which has no lanes of its own
	await drop(panel, { name: 'my bass.wav', buffer: clicks() });
	const fit = page.getByRole('dialog', { name: 'Fit the file to the song' });
	await expect(fit.getByRole('combobox', { name: 'What is it?' })).toHaveValue('bass');
	await expect(fit.getByRole('spinbutton', { name: 'Tempo of the file' })).toHaveValue('100');
	await fit.getByRole('radio', { name: /^Set the song to 100 BPM/ }).check();
	await fit.getByRole('button', { name: 'Done' }).click();
	await expect(page.getByRole('spinbutton', { name: 'Tempo' })).toHaveValue('100');

	await goTo(page, 'Record');
	await drop(panel.getByRole('region', { name: 'Record' }), {
		name: 'tune.mid',
		buffer: midiFile()
	});
	const midi = page.getByRole('dialog', { name: 'Bring in a MIDI file' });
	await expect(midi.getByRole('combobox', { name: /^Melody/ })).toHaveValue('tune');
	await midi.getByRole('button', { name: 'Cancel' }).click();
	await expect(midi).toHaveCount(0);

	await drop(panel.getByRole('region', { name: 'Record' }), {
		name: 'broken.wav',
		buffer: Buffer.from('this is no sound')
	});
	const message = page
		.getByRole('alert')
		.getByText('broken.wav: This browser can’t read that file');
	await expect(message).toBeVisible();
	await page
		.getByRole('region', { name: 'Messages' })
		.getByRole('button', { name: 'Dismiss' })
		.click();

	// taken out again with its track
	await goTo(page, 'Stems');
	await page.getByRole('button', { name: /^my bass, / }).click();
	await page.getByRole('button', { name: 'Tempo and key…' }).click();
	await fit.getByRole('button', { name: 'Take it out again' }).click();
	await expect(page.getByRole('button', { name: /^my bass, / })).toHaveCount(0);
	// the console says why the file could not be read; nothing else went wrong
	expect(errors.filter((e) => !/decode/i.test(e))).toEqual([]);
});

test('a tune is taken from a MIDI file for one section', async ({ page }) => {
	await openStudio(page);
	await page.getByRole('button', { name: 'Tune of Chorus 1: look and change' }).click();
	const from = async () => {
		await page.getByRole('button', { name: 'From a recording or MIDI' }).click();
		await page.getByRole('menuitem', { name: /^A MIDI file/ }).click();
	};
	await pick(page, from, { name: 'tune.mid', buffer: midiFile() });
	const dialog = page.getByRole('dialog', { name: 'Bring in a MIDI file' });
	// of two tracks only the one that is a tune is picked, and it begins with this section
	await expect(dialog.getByRole('combobox', { name: /^Low end/ })).toHaveValue('');
	await expect(dialog.getByRole('combobox', { name: 'Begin at' })).toHaveValue(/^\d+$/);
	await dialog.getByRole('button', { name: 'Bring it in' }).click();
	const notes = page.getByRole('listbox', { name: 'Tune of Chorus 1' }).getByRole('option');
	await expect(notes).toHaveCount(8);
	await expect(notes.first()).toHaveAccessibleName('C5, bar 1, beat 1');
});

test('a song is saved as a file, deleted, and opened from it again', async ({ page }) => {
	const errors = errorsOf(page);
	await openStudio(page);
	await page.getByRole('textbox', { name: 'Name of the song' }).fill('Kept');
	await page.keyboard.press('Enter');
	await inStrip(page, /^Outro/).click();
	await page.keyboard.press('Delete');
	await expect(inStrip(page, /./)).toHaveCount(5);
	await saved(page);

	await page.getByRole('button', { name: 'Songs' }).click();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('menuitem', { name: /^Save as a file/ }).click()
	]);
	expect(download.suggestedFilename()).toBe('Kept.yue2');
	const file = { name: 'Kept.yue2', buffer: await readFile(await download.path()) };

	// a question first, whose first answer keeps it
	const remove = async () => {
		await page.getByRole('button', { name: 'Songs' }).click();
		await page.getByRole('menuitem', { name: /^Delete this song/ }).click();
	};
	await remove();
	const question = page.getByRole('dialog', { name: 'Delete “Kept”' });
	await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(question).toHaveCount(0);
	await remove();
	await question.getByRole('button', { name: 'Delete', exact: true }).click();
	await expect(page.getByRole('textbox', { name: 'Name of the song' })).not.toHaveValue('Kept');

	await drop(page.getByRole('tabpanel'), file);
	await expect(page.getByRole('textbox', { name: 'Name of the song' })).toHaveValue('Kept');
	await expect(inStrip(page, /./)).toHaveCount(5);
	expect(errors).toEqual([]);
});
