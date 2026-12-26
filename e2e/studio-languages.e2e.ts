// The studio in Swedish and Ukrainian: every tab in the visitor's language with nothing left in
// English and nothing cut off, and the switch in the middle of work.
import { expect, test, type Page } from '@playwright/test';
import { started } from './started';
import { errorsOf, pastIntro } from './studio';

const TABS = { sv: ['Låt', 'Stems', 'Spela in', 'Nivåer', 'Export', 'Inställningar'] } as const;

/** Words of the interface that would be a text that was forgotten. */
const ENGLISH =
	/\b(the|this|your|with|from|take|takes|song|section|make|level|choose|nothing|before|after)\b/i;

/** What is on screen, without what stays in English in every language: style, lyrics, file names. */
const shown = (page: Page, lyrics: string) =>
	page.evaluate((lyrics) => {
		const out: string[] = [];
		const walk = (el: Element) => {
			if (el.closest('[lang="en"], select, textarea, option, .sr-only')) return;
			for (const node of el.childNodes) {
				if (node instanceof Text && (el as HTMLElement).offsetParent) {
					const text = node.data.trim();
					if (text && !lyrics.includes(text)) out.push(text);
				}
				if (node instanceof Element) walk(node);
			}
		};
		walk(document.querySelector('[role="tabpanel"]')!);
		walk(document.querySelector('nav')!);
		return out;
	}, lyrics);

/** Keys whose words stick out of them. */
const cut = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('button, [role="tab"], label')]
			.filter((el) => el.offsetParent && el.scrollWidth > el.clientWidth + 2)
			// what is meant to be cut says so itself
			.filter((el) => !/hidden|clip/.test(getComputedStyle(el).overflowX))
			.map((el) => el.innerText.trim().slice(0, 60))
			.filter(Boolean)
	);

for (const [locale, song, words] of [
	['sv-SE', 'Låt', /Gör låten|Så gör du|Ackord/],
	['uk-UA', 'Пісня', /Створити пісню|Акорди/]
] as const) {
	test.describe(`in a ${locale} browser`, () => {
		test.use({ locale, viewport: { width: 1280, height: 800 } });

		test('every tab speaks it, and every key has room for its words', async ({ page }) => {
			test.setTimeout(120_000);
			const errors = errorsOf(page);
			await pastIntro(page);
			await page.goto('./?mock');
			await started(page);
			await expect(page.getByRole('tab', { name: song, exact: true })).toBeVisible();
			await expect(page.getByRole('tabpanel')).toContainText(words);
			// the starter song's words are in English everywhere, as the model reads them
			const lyrics = await page
				.locator('textarea')
				.evaluateAll((all) => all.map((field) => (field as HTMLTextAreaElement).value).join());
			const tabs = page.getByRole('tab');
			for (let i = 0; i < (await tabs.count()); i++) {
				await tabs.nth(i).click();
				await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
				await page.waitForTimeout(400);
				const left = (await shown(page, lyrics)).filter((text) => ENGLISH.test(text));
				expect(left, `tab ${i + 1}`).toEqual([]);
				expect(await cut(page), `tab ${i + 1}`).toEqual([]);
			}
			expect(errors).toEqual([]);
		});
	});
}

test('the language changes in the middle of work, and so do messages that stand there', async ({
	page
}) => {
	await pastIntro(page);
	await page.goto('./?mock');
	await started(page);
	await page.getByRole('button', { name: 'Delete Intro' }).first().click();
	await expect(page.getByText('Intro deleted.')).toBeVisible();
	await page.getByRole('combobox', { name: 'Language' }).selectOption('sv');
	await expect(page.getByText('Intro är borttagen.')).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
	for (const name of TABS.sv)
		await expect(page.getByRole('tab', { name, exact: true })).toBeVisible();
	// beside what was said, not the one at the top, which names the step
	await page.getByRole('button', { name: 'Ångra', exact: true }).click();
	await expect(page.getByRole('option', { name: /^Intro, 4 takter/ })).toBeVisible();
});
