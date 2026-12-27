// A song in the studio from the first visit to the finished files, on the stand-ins of ?mock: chords
// heard and changed, words written, the song made and split, a section and a stem made again, files
// brought in, a voice recorded, corrected and sung anew, mixed, exported, and all of it there again
// after a reload.
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
	allMade,
	clicks,
	errorsOf,
	goTo,
	humming,
	inStrip,
	makeSong,
	midiFile,
	openStudio,
	pick,
	saved
} from './studio';

test.use({ launchOptions: { args: humming() }, permissions: ['microphone'] });

/** A clip in the lanes by its track and section. */
const clip = (page: Page, track: string, section: string) =>
	page.getByRole('button', { name: new RegExp(`^${track}, ${section}\\b.*take`) });

/** The bar and beat of the clock at the top. */
const bar = (page: Page) => page.getByRole('timer', { name: 'Bar' }).textContent();

/** Presses a key that saves a file, and reads the file. */
async function save(page: Page, name: string | RegExp = /^Save the/) {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name }).click()
	]);
	return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

test('a song from its chords to the finished files', async ({ page }) => {
	test.setTimeout(300_000);
	const errors = errorsOf(page);

	await test.step('the first visit finds a song, and its chords can be heard', async () => {
		await openStudio(page);
		await expect(page.getByRole('textbox', { name: 'Name of the song' })).toHaveValue(
			'Nearly there'
		);
		await page.getByRole('button', { name: 'Play the chords of Verse 1' }).click();
		// the key is the one to stop them now
		const verse = page.getByRole('region', { name: 'Verse 1' });
		await verse.getByRole('button', { name: 'Stop' }).click();
		// and the transport plays the whole song with the app's own instruments
		await page.getByRole('button', { name: 'Play', exact: true }).click();
		await expect.poll(() => bar(page)).not.toMatch(/^\s*1\s*\.\s*1\s*$/);
		await page.keyboard.press('Space');
		await page.getByRole('button', { name: 'To the start' }).click();
	});

	await test.step('chords are changed by typing and by pressing, words are written', async () => {
		await page.getByRole('button', { name: 'Verse 1, bar 2: F' }).click();
		await page.keyboard.press('Enter');
		await page.keyboard.type('Dm7');
		await page.keyboard.press('Enter');
		await expect(page.getByRole('button', { name: 'Verse 1, bar 2: Dm7' })).toBeVisible();
		await page.getByRole('button', { name: 'Verse 1, bar 4: G' }).click();
		const panel = page.getByRole('complementary');
		await panel
			.getByRole('button', { name: /^E7?\b/ })
			.first()
			.click();
		await expect(page.getByRole('button', { name: /^Verse 1, bar 4: E/ })).toBeVisible();

		const words = page.getByRole('textbox', { name: 'Lyrics of Intro' });
		await words.fill('Hey, hey, the bay');
		await expect(page.getByRole('button', { name: 'Undo: lyrics' })).toBeEnabled();
	});

	await test.step('the song is made, and split into stems', async () => {
		await makeSong(page);
		await goTo(page, 'Stems');
		for (const stem of ['Vocals', 'Drums', 'Bass', 'Guitar', 'Piano', 'Other'])
			await expect(clip(page, stem, 'Verse 1')).toBeVisible();
	});

	await test.step('a section is made again in its song', async () => {
		await page.getByRole('button', { name: 'Chorus 1, bars 13 to 20' }).click();
		await page.getByRole('button', { name: 'Make 2 takes' }).click();
		await expect(page.getByText('Chorus 1: 2 takes are ready.')).toBeVisible({ timeout: 90_000 });
		await expect(clip(page, 'Vocals', 'Chorus 1')).toHaveAccessibleName(/take 1 of 3/);
		// what is beside it is left alone
		await expect(clip(page, 'Vocals', 'Verse 1')).toHaveAccessibleName(/take 1 of 1/);
	});

	await test.step('takes are changed while it plays', async () => {
		await inStrip(page, /^Chorus 1/).dblclick();
		await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
		await clip(page, 'Vocals', 'Chorus 1').click();
		await page.keyboard.press('Alt+ArrowDown');
		await expect(clip(page, 'Vocals', 'Chorus 1')).toHaveAccessibleName(/take 2 of 3/);
		await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
		await page.keyboard.press('Space');
		await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
	});

	await test.step('the bass is replaced by one that plays alone', async () => {
		await clip(page, 'Bass', 'Verse 1').click();
		const panel = page.getByRole('complementary');
		await expect(panel.getByRole('heading', { name: 'Bass alone, another take' })).toBeVisible();
		await panel.getByRole('radio', { name: '2', exact: true }).check({ force: true });
		await panel.getByRole('button', { name: 'Make 2 takes' }).click();
		await expect(page.getByText('Bass, Verse 1: 2 takes are ready.')).toBeVisible({
			timeout: 90_000
		});
		await panel.getByRole('button', { name: 'The next take' }).click();
		await expect(clip(page, 'Bass', 'Verse 1')).toHaveAccessibleName(/take 2 of 3/);
		await expect(panel.getByText('Take 2 of 3')).toBeVisible();
	});

	await test.step('a sound file comes in and is fitted to the tempo', async () => {
		const add = async () => {
			await page.getByRole('button', { name: 'Add a track' }).click();
			await page.getByRole('menuitem', { name: /^Sound files/ }).click();
		};
		await pick(page, add, { name: 'shaker beat.wav', buffer: clicks() });
		const dialog = page.getByRole('dialog', { name: 'Fit the file to the song' });
		await expect(dialog.getByRole('spinbutton', { name: 'Tempo of the file' })).toHaveValue('100');
		// its name says what it is
		await expect(dialog.getByRole('combobox', { name: 'What is it?' })).toHaveValue('drums');
		await dialog.getByRole('button', { name: 'Done' }).click();
		await expect(dialog).toHaveCount(0);
		await expect(page.getByRole('group', { name: 'shaker beat' })).toBeVisible();
	});

	await test.step('a MIDI file brings a tune and a stem', async () => {
		const add = async () => {
			await page.getByRole('button', { name: 'Add a track' }).click();
			await page.getByRole('menuitem', { name: /^MIDI files/ }).click();
		};
		await pick(page, add, { name: 'idea.mid', buffer: midiFile() });
		const dialog = page.getByRole('dialog', { name: 'Bring in a MIDI file' });
		await expect(dialog.getByRole('combobox', { name: /^Melody/ })).toHaveValue('tune');
		await expect(dialog.getByRole('combobox', { name: /^Low end/ })).toHaveValue('track');
		await dialog.getByRole('combobox', { name: 'Begin at' }).selectOption({ label: 'Outro' });
		await dialog.getByRole('button', { name: 'Bring it in' }).click();
		await expect(page.getByRole('group', { name: 'Low end' })).toBeVisible();
		await goTo(page, 'Song');
		await expect(
			page.getByRole('button', { name: 'Tune of Outro: look and change' })
		).toBeVisible();
	});

	await test.step('a voice is recorded over a section', async () => {
		await goTo(page, 'Record');
		await inStrip(page, /^Verse 2/).click();
		await page.getByRole('button', { name: 'Record', exact: true }).click();
		// the first time there is a moment to try the microphone
		await expect(page.getByText(/^The microphone is on/)).toBeVisible();
		await page.keyboard.press('r');
		await expect(page.getByRole('button', { name: 'Stop and keep' })).toBeVisible();
		// eight bars at 104 a minute, and it ends by itself
		await expect(page.getByRole('button', { name: 'Use Take 1, Verse 2 in the song' })).toBeVisible(
			{
				timeout: 40_000
			}
		);
		await expect(page.getByRole('button', { name: 'Undo: use of the recording' })).toBeEnabled();
	});

	await test.step('its notes are found, corrected, and sung by the model', async () => {
		await page.getByRole('button', { name: 'Have it performed: Take 1, Verse 2' }).click();
		await expect(
			page.getByRole('heading', { name: 'Take 1, Verse 2, as an AI stem' })
		).toBeVisible();
		const notes = page.getByRole('listbox', { name: 'Notes heard in Verse 2' }).getByRole('option');
		await expect(notes.first()).toBeVisible({ timeout: 60_000 });
		expect(await notes.count()).toBeGreaterThan(8);
		await notes.first().click();
		const before = await notes.first().getAttribute('aria-label');
		await page.keyboard.press('ArrowUp');
		await expect(notes.first()).not.toHaveAttribute('aria-label', before!);
		await expect(page.getByRole('button', { name: 'Undo: notes', exact: true })).toBeEnabled();

		await page.getByRole('radio', { name: '1', exact: true }).last().check({ force: true });
		await page.getByRole('button', { name: 'Make 1 take' }).click();
		await expect(page.getByText('Vocals, Verse 2: a new take is ready.')).toBeVisible({
			timeout: 90_000
		});
		await page.getByRole('button', { name: 'Use Take 2 in the song' }).click();
		await allMade(page);
	});

	await test.step('it is mixed', async () => {
		await goTo(page, 'Levels');
		await page.getByRole('button', { name: 'Voice in front' }).click();
		await expect(page.getByRole('button', { name: 'Undo: all levels' })).toBeEnabled({
			timeout: 30_000
		});
		const drums = page.getByRole('slider', { name: 'Drums, level', exact: true });
		const was = await drums.getAttribute('aria-valuetext');
		await drums.focus();
		await page.keyboard.press('ArrowDown');
		await expect(drums).not.toHaveAttribute('aria-valuetext', was!);
	});

	await test.step('every kind of file is saved', async () => {
		await goTo(page, 'Export');
		await page.getByRole('button', { name: 'Make the file' }).click();
		await expect(page.getByRole('button', { name: 'Save the file' })).toBeVisible({
			timeout: 60_000
		});
		const mix = await save(page);
		expect(mix.name).toBe('Nearly there.wav');
		expect(mix.bytes.subarray(0, 4).toString()).toBe('RIFF');
		expect(mix.bytes.length).toBeGreaterThan(20_000_000);

		const kinds = page.getByRole('group', { name: 'What to export' });
		const kind = (name: RegExp) => kinds.getByRole('radio', { name }).check({ force: true });
		await kind(/^Stems/);
		await page.getByRole('button', { name: 'Make the file' }).click();
		await expect(page.getByRole('button', { name: 'Save the file' })).toBeVisible({
			timeout: 120_000
		});
		const stems = await save(page);
		expect(stems.name).toBe('Nearly there, stems.zip');
		for (const name of ['Vocals.wav', 'Bass.wav', 'shaker beat.wav', 'Low end.wav'])
			expect(stems.bytes.includes(name), name).toBe(true);

		await kind(/^Chords and notes/);
		const midi = await save(page);
		expect([midi.name, midi.bytes.subarray(0, 4).toString()]).toEqual(['Nearly there.mid', 'MThd']);
		await kind(/^Lyrics/);
		const lyrics = await save(page);
		expect(lyrics.name).toBe('Nearly there, lyrics.txt');
		expect(lyrics.bytes.toString()).toContain('Hey, hey, the bay');
		await kind(/^The whole project/);
		const project = await save(page);
		expect([project.name, project.bytes.subarray(0, 2).toString()]).toEqual([
			'Nearly there.yue2',
			'PK'
		]);
	});

	await test.step('a reload brings all of it back', async () => {
		await saved(page);
		await page.reload();
		await expect(page.getByRole('tabpanel', { name: 'Export' })).toBeVisible();
		await goTo(page, 'Stems');
		await expect(clip(page, 'Bass', 'Verse 1')).toHaveAccessibleName(/take 2 of 3/);
		await expect(page.getByRole('group', { name: 'Recording' })).toBeVisible();
		// how the takes came out is remembered too
		await clip(page, 'Bass', 'Verse 1').click();
		await expect(page.getByRole('complementary').getByText('Clean', { exact: true })).toBeVisible();
	});

	await test.step('what was deleted comes back', async () => {
		await page.keyboard.press('Delete');
		await expect(clip(page, 'Bass', 'Verse 1')).toHaveCount(0);
		await page.keyboard.press('ControlOrMeta+z');
		await expect(clip(page, 'Bass', 'Verse 1')).toHaveAccessibleName(/take 2 of 3/);
	});

	expect(errors).toEqual([]);
});
