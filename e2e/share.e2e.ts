// Share links (src/lib/ui/share.ts): a take's link, opened in another browser, sets the form to
// make the same song, and making it does. Against the mock engine (no GPU): its sound hardly
// shows the seeds, so what makes the song is compared as the takes were saved: the engine and
// files, the whole request, the seeds, the score and its token ids, the music tokens.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { started } from './started';

/** A saved take's fields that make its song (src/lib/ui/takes-db.ts). */
interface Saved {
	createdAt: number;
	selection: Record<string, string>;
	request: Record<string, unknown>;
	lmSeed: number;
	seed: number;
	score: string;
	abcIds?: number[];
	tokens: number[];
	music?: unknown;
}

/** What makes the newest take's song, as saved in IndexedDB. */
function savedTake(page: Page) {
	return page.evaluate(
		() =>
			new Promise<Omit<Saved, 'createdAt'> | undefined>((resolve, reject) => {
				const open = indexedDB.open('yue2-web');
				open.onerror = () => reject(open.error ?? new Error('IndexedDB'));
				open.onsuccess = () => {
					const db = open.result;
					const all = db.transaction('takes').objectStore('takes').getAll();
					all.onerror = () => reject(all.error ?? new Error('IndexedDB'));
					all.onsuccess = () => {
						db.close();
						const [t] = (all.result as Saved[]).sort((a, b) => b.createdAt - a.createdAt);
						resolve(
							t && {
								selection: t.selection,
								request: t.request,
								lmSeed: t.lmSeed,
								seed: t.seed,
								score: t.score,
								abcIds: t.abcIds,
								tokens: t.tokens,
								music: t.music
							}
						);
					};
				};
			})
	);
}

/**
 * `link` carrying `tokens` as its music (src/lib/ui/share.ts packMusic()), as a new take's link
 * does when its own run would write other music.
 */
function withMusic(page: Page, link: string, tokens: number[]): Promise<string> {
	return page.evaluate(
		async ({ link, tokens }) => {
			const b64 = (bytes: Uint8Array) =>
				btoa(String.fromCharCode(...bytes))
					.replaceAll('+', '-')
					.replaceAll('/', '_')
					.replace(/=+$/, '');
			const bytesOf = (text: string) =>
				Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) =>
					c.charCodeAt(0)
				);
			const pipe = async (bytes: Uint8Array<ArrayBuffer>, stream: TransformStream) =>
				new Uint8Array(
					await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()
				);
			const url = new URL(link);
			const json = await pipe(
				bytesOf(url.hash.slice('#song='.length)),
				new DecompressionStream('deflate-raw')
			);
			const song = JSON.parse(new TextDecoder().decode(json)) as Record<string, unknown>;
			const packed = new Uint8Array(tokens.length * 2);
			tokens.forEach((t, i) => {
				packed[2 * i] = t & 0xff;
				packed[2 * i + 1] = t >> 8;
			});
			song.music = b64(packed);
			const text = new TextEncoder().encode(JSON.stringify(song));
			url.hash = `song=${b64(await pipe(text, new CompressionStream('deflate-raw')))}`;
			return url.href;
		},
		{ link, tokens }
	);
}

/** SHA-256 of a take's WAV, as the page holds it. */
async function wavHash(page: Page, take: Locator): Promise<string> {
	const src = await take.locator('audio').getAttribute('src');
	return page.evaluate(async (url) => {
		const bytes = await (await fetch(url!)).arrayBuffer();
		const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
		return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
	}, src);
}

test('a shared take is made again, the same, from its link', async ({
	baseURL,
	browser,
	context,
	page
}) => {
	test.setTimeout(300_000);
	const origin = new URL(baseURL!).origin;
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);

	// A take in simple mode (new seeds every run), with words of its own
	await page.goto('/quick?mock');
	await started(page);
	const lyrics = '[Verse]\nSung again from a link\nNote for note\n';
	await page.getByRole('textbox', { name: 'Lyrics' }).fill(lyrics);
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	const take = page.locator('article.take').first();
	await take.getByRole('button', { name: 'Share' }).click();
	await expect(take.getByRole('button', { name: 'Link copied' })).toBeVisible();
	const link = await page.evaluate(() => navigator.clipboard.readText());
	// the page's address without its query string (?mock), the song in the fragment
	expect(link.startsWith(`${origin}/quick#song=`)).toBe(true);
	expect(link.slice(`${origin}/quick#song=`.length)).toMatch(/^[\w-]+$/);
	await page.getByRole('radio', { name: 'Pro' }).click();
	const seeds = await take.getByTitle('Music seed · sound seed').textContent();
	const wav = await wavHash(page, take);
	await expect.poll(() => savedTake(page)).toBeTruthy();
	const made = await savedTake(page);

	// A clipboard that refuses: the link in a field, selected, to copy by hand
	await page.evaluate(() => {
		navigator.clipboard.writeText = () => Promise.reject(new DOMException('', 'NotAllowedError'));
	});
	await take.getByRole('button', { name: 'Share' }).click();
	const manual = take.getByRole('textbox', { name: 'Copy this link to share the song:' });
	await expect(manual).toHaveValue(link);
	await expect(manual).toBeFocused();

	// Another browser: no takes, no settings. ?mock, as the take was made with the mock engine.
	const other = await browser.newContext({ baseURL: origin, locale: 'en-US' });
	const visitor = await other.newPage();
	visitor.on('pageerror', (e) => errors.push(e.message));
	// The link as it was made before the editor took the front page: that sends it on here.
	await visitor.goto(link.replace('/quick#', '/?mock#'));
	await started(visitor);
	// shown with the song already in the form (held until then), at once
	expect(await visitor.getByRole('textbox', { name: 'Lyrics' }).inputValue()).toBe(lyrics);
	const notice = visitor.getByText('A shared song is in the form');
	await expect(notice).toBeVisible();
	// Pro mode, the take's seeds kept; the link has left the address
	await expect(visitor.getByRole('radio', { name: 'Pro' })).toBeChecked();
	await expect(visitor.getByLabel('Keep these seeds')).toBeChecked();
	const [lmSeed, seed] = seeds!.split('·').map((s) => s.trim());
	await expect(visitor.getByLabel(/^Music seed/)).toHaveValue(lmSeed);
	await expect(visitor.getByLabel(/^Sound seed/)).toHaveValue(seed);
	await expect.poll(() => visitor.url()).toBe(`${origin}/quick?mock`);
	await expect(visitor.locator('article.take')).toHaveCount(0);

	// Made again: the same seeds and the same sound
	await visitor.getByRole('button', { name: 'Make the song' }).click();
	await expect(visitor.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	await expect(notice).toHaveCount(0);
	const again = visitor.locator('article.take').first();
	await expect(again.getByTitle('Music seed · sound seed')).toHaveText(seeds!);
	expect(await wavHash(visitor, again)).toBe(wav);
	await expect.poll(() => savedTake(visitor)).toEqual(made);

	// A link pasted into an open page; Undo puts the form back as it was
	const words = visitor.getByRole('textbox', { name: 'Lyrics' });
	await words.fill('[Verse]\nMy own words');
	await visitor.evaluate((hash) => (location.hash = hash), new URL(link).hash);
	await expect(notice).toBeVisible();
	await expect(words).toHaveValue(lyrics);
	await expect.poll(() => visitor.url()).toBe(`${origin}/quick?mock`);
	await visitor.getByRole('button', { name: 'Undo' }).click();
	await expect(notice).toHaveCount(0);
	await expect(words).toHaveValue('[Verse]\nMy own words');

	// A link that carries its music: sung as it is while the form is as the link set it
	const music = [...made!.tokens].reverse();
	await visitor.evaluate(
		(hash) => (location.hash = hash),
		new URL(await withMusic(visitor, link, music)).hash
	);
	await expect(visitor.getByText('Its music comes with the link')).toBeVisible();
	await visitor.getByRole('button', { name: 'Make the song' }).click();
	await expect(visitor.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	await expect.poll(() => savedTake(visitor).then((t) => t?.tokens)).toEqual(music);
	// its link carries that music on (what wrote it isn't known here)
	expect((await savedTake(visitor))!.music).toBeNull();

	// A broken link says so and leaves the form as it is
	await expect(visitor.getByText('Its music comes with the link')).toHaveCount(0);
	await words.fill('[Verse]\nMy own words');
	// saved (300 ms after a change), should the link reload the page
	await expect
		.poll(() => visitor.evaluate(() => localStorage.getItem('yue2.settings.v1')))
		.toContain('My own words');
	await visitor.goto('/quick?mock#song=c2hvcnQ');
	await started(visitor);
	const broken = visitor.getByText('This share link can’t be read.');
	await expect(broken).toBeVisible();
	await expect(words).toHaveValue('[Verse]\nMy own words');
	await expect.poll(() => visitor.url()).toBe(`${origin}/quick?mock`);
	// dismissed, the focus goes on to the go button
	await visitor.getByRole('button', { name: 'Dismiss' }).click();
	await expect(broken).toHaveCount(0);
	await expect(visitor.getByRole('button', { name: 'Make the song' })).toBeFocused();

	await other.close();
	expect(errors).toEqual([]);
});
