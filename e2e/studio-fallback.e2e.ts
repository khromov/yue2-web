// A server whose own engine doesn't do on its graphics card: the studio says so once, in the middle of the page, and
// Settings goes on saying it.
import { expect, test } from '@playwright/test';
import type { RemoteInfo } from '../src/lib/remote/protocol';
import { errorsOf, goTo, openStudio } from './studio';

const SERVER = 'http://127.0.0.1:8787';
const json: RemoteInfo = {
	waiting: 0,
	running: false,
	maxQueue: 20,
	gpu: 'Vulkan · Blood',
	models: { 'ftw-4.6b': ['Q6_K'] },
	decoders: ['rs-x3-v2'],
	mock: true,
	maxDuration: 300,
	maxSteps: 100,
	engine: 'blood',
	kinds: ['plan', 'generate', 'music', 'render'],
	emphasis: true,
	local: true,
	fallback: { why: 'self-test', detail: 'the attention: ours round differently', engine: 'cpp' }
};

test('a server that falls back on another engine is told of in a dialog, once', async ({
	page
}) => {
	const errors = errorsOf(page);
	await page.addInitScript(() =>
		localStorage.setItem('yue2.studio.settings', JSON.stringify({ place: 'server' }))
	);
	let asked = 0;
	await page.route(`${SERVER}/api/info`, (route) => {
		asked++;
		return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
	});
	await page.clock.install();
	await openStudio(page, `./?mock&remote=${encodeURIComponent(SERVER)}`);
	const dialog = page.getByRole('dialog', { name: 'Another engine makes the music' });
	await expect(dialog).toContainText('the C++ engine it was ported from does the work');
	await expect(dialog).toContainText('the attention: ours round differently');
	await dialog.getByRole('button', { name: 'All right' }).click();
	await expect(dialog).toHaveCount(0);
	await goTo(page, 'Settings');
	await expect(page.getByText('the C++ engine makes the songs, and takes longer')).toBeVisible();
	await expect(page.getByText('Blood · C++ (ggml)')).toBeVisible();
	// asked again, the server says the same: that is no news
	const before = asked;
	await page.clock.runFor(16_000);
	await expect.poll(() => asked).toBeGreaterThan(before);
	await expect(dialog).toHaveCount(0);
	expect(errors).toEqual([]);
});

test('it is not told of where songs are made in the browser', async ({ page }) => {
	await page.addInitScript(() =>
		localStorage.setItem('yue2.studio.settings', JSON.stringify({ place: 'browser' }))
	);
	await page.route(`${SERVER}/api/info`, (route) =>
		route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } })
	);
	const told = page.waitForResponse(`${SERVER}/api/info`);
	await openStudio(page, `./?mock&remote=${encodeURIComponent(SERVER)}`);
	await told;
	// there for whoever thinks of making songs on the server
	await goTo(page, 'Settings');
	await expect(page.getByText('the C++ engine makes the songs, and takes longer')).toBeVisible();
	await expect(page.getByRole('dialog', { name: 'Another engine makes the music' })).toHaveCount(0);
});
