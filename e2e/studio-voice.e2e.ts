// The words read aloud while the song plays, on the stand-in of ?mock: a tone for each word, and
// nothing to download.
import { expect, test, type Page } from '@playwright/test';
import { errorsOf, goTo, openStudio } from './studio';

const key = (page: Page) =>
	page
		.getByRole('group', { name: 'Playing' })
		.getByRole('button', { name: /words (?:are read )?aloud/ });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Words read aloud' });
const way = (page: Page, name: 'Off' | 'Read' | 'Sing') =>
	panel(page).getByRole('radio', { name, exact: true });
const settings = (page: Page) =>
	page.evaluate(
		() =>
			(JSON.parse(localStorage.getItem('yue2.studio.settings') ?? '{}') as { voice?: unknown })
				.voice
	);

/** A worker starts, and CI has little to start it with. */
const SLOW = { timeout: 20_000 };

/** Notes what each line that is made is for, and what the speakers get. */
async function listen(page: Page) {
	await page.addInitScript(() => {
		const heard = { lines: 0, peak: 0 };
		Object.assign(window, { heard });
		// a node's connect(), with an ear on what goes to the speakers
		const connect = Reflect.get(AudioNode.prototype, 'connect') as (...a: unknown[]) => unknown;
		const connected = function (this: AudioNode, to: unknown, ...rest: unknown[]) {
			if (to instanceof AudioDestinationNode) {
				const ear = new AnalyserNode(this.context, { fftSize: 2048 });
				connect.call(this, ear);
				const samples = new Float32Array(2048);
				setInterval(() => {
					ear.getFloatTimeDomainData(samples);
					for (const x of samples) heard.peak = Math.max(heard.peak, Math.abs(x));
				}, 30);
			}
			return connect.call(this, to, ...rest);
		};
		Reflect.set(AudioNode.prototype, 'connect', connected);
		const Real = Worker;
		window.Worker = class extends Real {
			constructor(url: string | URL, o?: WorkerOptions) {
				super(url, o);
				this.addEventListener('message', ({ data }: MessageEvent<{ type?: string }>) => {
					if (data?.type === 'made') heard.lines++;
				});
			}
		};
	});
	const now = () =>
		page.evaluate(() => (window as unknown as { heard: { lines: number; peak: number } }).heard);
	return { lines: async () => (await now()).lines, peak: async () => (await now()).peak };
}

test('the words are read aloud: on, heard, another way, off, and remembered', async ({ page }) => {
	const errors = errorsOf(page);
	const heard = await listen(page);
	// without the app's own chords there is only the voice to hear
	await page.addInitScript(() => {
		if (!localStorage.getItem('yue2.studio.settings'))
			localStorage.setItem('yue2.studio.settings', JSON.stringify({ guide: 'off' }));
	});
	await openStudio(page);
	await expect(key(page)).toHaveAccessibleName('Read the words aloud');
	expect(await heard.lines()).toBe(0);

	await key(page).click();
	await expect(way(page, 'Off')).toBeChecked();
	await way(page, 'Read').click();
	await expect(key(page)).toHaveAccessibleName('The words are read aloud');
	// two verses and a chorus that comes twice, ahead of any playing
	await expect.poll(heard.lines, SLOW).toBe(12);
	await page.keyboard.press('Escape');
	await expect(panel(page)).toBeHidden();

	const strip = page.getByRole('listbox', { name: 'Sections of the song' });
	await strip.getByRole('option', { name: /Verse 1/ }).click();
	await page.keyboard.press('l');
	await page.keyboard.press('Space');
	await expect.poll(heard.peak, SLOW).toBeGreaterThan(0.03);

	// another way while it plays: made anew, as the notes are others
	await key(page).click();
	await way(page, 'Sing').click();
	await expect.poll(heard.lines, SLOW).toBe(24);
	expect(await settings(page)).toEqual({ on: true, way: 'sing' });
	await page.keyboard.press('Escape');
	await page.keyboard.press('Space');

	await page.reload();
	await expect(key(page)).toHaveAccessibleName('The words are read aloud');
	await expect.poll(heard.lines, SLOW).toBe(12);
	// the key of the keyboard, which remembers the way
	await page.keyboard.press('v');
	await expect(key(page)).toHaveAccessibleName('Read the words aloud');
	expect(await settings(page)).toEqual({ way: 'sing' });
	await page.keyboard.press('v');
	await key(page).click();
	await expect(way(page, 'Sing')).toBeChecked();
	await way(page, 'Off').click();
	await page.reload();
	await expect(key(page)).toHaveAccessibleName('Read the words aloud');
	expect(errors).toEqual([]);
});

test('it says where it has nothing to read, and has a level in the headphones', async ({
	page
}) => {
	const errors = errorsOf(page);
	await openStudio(page);
	await page.keyboard.press('v');
	await goTo(page, 'Record');
	await expect(page.getByRole('slider', { name: /Words aloud/ })).toBeVisible();
	await goTo(page, 'Song');

	const words = page.getByRole('textbox', { name: /^Lyrics/ });
	const swedish = 'Solen går ner över havet\nOch jag väntar på dig här';
	for (let i = 0; i < (await words.count()); i++) await words.nth(i).fill(swedish);
	await key(page).click();
	await expect(panel(page)).toContainText('There is no Swedish voice yet');
	for (let i = 0; i < (await words.count()); i++) await words.nth(i).fill('');
	await expect(panel(page)).toContainText('There are no words to read');
	expect(errors).toEqual([]);
});
