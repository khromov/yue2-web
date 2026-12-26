// The front page: a page about the studio for whoever has no JavaScript, whose place the studio
// takes otherwise, unseen (src/routes/+page.svelte, src/app.html). And the share links from before the
// editor was there, which go on to Quick song. Runs at the root and under the production base path:
// every URL here is relative to the project's baseURL.
import { expect, test, type Page } from '@playwright/test';
import { started } from './started';

const about = (page: Page) => page.locator('#about-title');

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false, locale: 'sv-SE' });

	test('the front page says what the studio is, in English, and leads to Quick song', async ({
		page
	}) => {
		await page.goto('./');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page).toHaveTitle(
			'YuE2 Studio · a free Suno alternative that runs on your own computer'
		);
		await expect(page.locator('meta[name="description"]')).toHaveCount(1);
		await expect(page.locator('meta[name="description"]')).toHaveAttribute(
			'content',
			/^A free music editor in your browser/
		);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			/From chords and lyrics\s*to a finished mix\./
		);
		await expect(page.getByRole('heading', { level: 3 })).toHaveText([
			'Song',
			'Stems',
			'Record',
			'Levels',
			'Export'
		]);
		// (Playwright's text search passes over <noscript>)
		const notice = page.locator('noscript p');
		await expect(notice).toBeVisible();
		await expect(notice).toHaveText(/^The studio needs JavaScript\./);
		await expect(page.locator('footer')).toContainText('Non-commercial use only.');
		await page.getByRole('link', { name: 'Open Quick song' }).click();
		await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
		await page.getByRole('link', { name: 'The studio' }).click();
		await expect(about(page)).toBeVisible();
	});
});

/** Installed before the page loads: whether the page about the studio was ever on screen. */
function watch() {
	const w = window as unknown as { aboutSeen: boolean; aboutThere: boolean };
	w.aboutSeen = false;
	w.aboutThere = false;
	const check = () => {
		const title = document.getElementById('about-title');
		if (!title) return;
		w.aboutThere = true;
		if (getComputedStyle(title).visibility !== 'visible') return;
		w.aboutSeen = true;
		// for a page that is left before anybody can ask it
		(window as unknown as { sawAbout?: () => void }).sawAbout?.();
	};
	new MutationObserver(check).observe(document, {
		childList: true,
		subtree: true,
		attributes: true
	});
	const frame = () => {
		check();
		requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}

for (const [locale, lang] of [
	['en-US', 'en'],
	['sv-SE', 'sv'],
	['uk-UA', 'uk']
]) {
	test.describe(`a ${locale} browser`, () => {
		test.use({ locale });

		test('sees the studio at once, never the page about it', async ({ page }) => {
			const problems: string[] = [];
			page.on('console', (m) => {
				if (/hydrat|svelte\.dev\/e\//i.test(m.text())) problems.push(m.text());
			});
			page.on('pageerror', (e) => problems.push(e.message));
			await page.addInitScript(watch);
			await page.goto('./?mock');
			await started(page);
			const seen = await page.evaluate(() => {
				const w = window as unknown as { aboutSeen: boolean; aboutThere: boolean };
				return { there: w.aboutThere, seen: w.aboutSeen };
			});
			expect(seen).toEqual({ there: true, seen: false });
			await expect(about(page)).toHaveCount(0);
			await expect(page.locator('html')).toHaveAttribute('lang', lang);
			await expect(page.locator('html')).not.toHaveAttribute('data-hold');
			await expect(page.locator('main')).toBeVisible();
			expect(problems).toEqual([]);
		});
	});
}

test('the studio and Quick song lead to each other without a load, each with its title', async ({
	page
}) => {
	await page.goto('./quick?mock');
	await started(page);
	await page.evaluate(() => ((window as unknown as { same: boolean }).same = true));
	await page.addScriptTag({ content: `(${watch.toString()})()` });
	await page.getByRole('link', { name: 'The studio' }).click();
	await expect(page).toHaveTitle(/^YuE2 Studio/);
	await expect(page.locator('main')).toBeVisible();
	await expect(page.locator('meta[name="description"]')).toHaveCount(1);
	await page.goBack();
	await expect(page).toHaveTitle(/^Quick song/);
	await expect(page.getByRole('heading', { name: 'Your song' })).toBeVisible();
	const { same, there } = await page.evaluate(() => {
		const w = window as unknown as { same?: boolean; aboutThere: boolean };
		return { same: w.same, there: w.aboutThere };
	});
	// nor does the page about the studio come up on the way
	expect({ same, there }).toEqual({ same: true, there: false });
});

test.describe('a share link to the front page', () => {
	/** The song's part of the address, and what is around it. */
	const link = '#song=c2hvcnQ';

	test('goes on to Quick song with its query and fragment, nothing shown on the way', async ({
		page
	}) => {
		let saw = false;
		await page.exposeFunction('sawAbout', () => {
			saw = true;
		});
		await page.addInitScript(watch);
		await page.goto(`./?mock${link}`);
		await expect(page.getByText('This share link can’t be read.')).toBeVisible();
		const url = new URL(page.url());
		expect([url.pathname.split('/').pop(), url.search]).toEqual(['quick', '?mock']);
		expect(saw).toBe(false);
		// its own entry in the history is gone: Back doesn't lead into it again
		expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2);
	});

	test('goes on when it is pasted into the open editor', async ({ page }) => {
		await page.goto('./?mock');
		await started(page);
		await page.evaluate((hash) => (location.hash = hash), link);
		await page.waitForURL(/\/quick\?mock/);
		await started(page);
		await expect(page.getByText('This share link can’t be read.')).toBeVisible();
	});

	test('leaves any other fragment alone', async ({ page }) => {
		await page.goto('./?mock#songs');
		await started(page);
		expect(new URL(page.url()).hash).toBe('#songs');
		expect(new URL(page.url()).pathname.endsWith('/')).toBe(true);
	});
});

test.describe('when the studio can’t be loaded', () => {
	test.use({ locale: 'sv-SE' });

	test('the page about it shows, says so in the visitor’s language, and can try again', async ({
		page
	}) => {
		// the page's own chunks are named in its HTML; the studio's are asked for later
		const html = await (await page.request.get('./')).text();
		await page.route('**/_app/immutable/chunks/*.js', (route) =>
			html.includes(new URL(route.request().url()).pathname.split('/').pop()!)
				? route.continue()
				: route.abort()
		);
		await page.goto('./?mock');
		await started(page);
		await expect(about(page)).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
		const notice = page.getByRole('alert');
		await expect(notice).toContainText('Studion kunde inte laddas.');
		await page.unrouteAll();
		await notice.getByRole('button', { name: 'Försök igen' }).click();
		await expect(about(page)).toHaveCount(0);
		await expect(page.locator('main')).toBeVisible();
	});
});
