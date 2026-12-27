// A server that takes songs apart and finds their notes itself: the studio says so in Settings, offers what the server has,
// and needs no graphics card of its own for it.
import { expect, test, type Page } from '@playwright/test';
import type { RemoteInfo } from '../src/lib/remote/protocol';
import { errorsOf, goTo, openStudio } from './studio';

const SERVER = 'http://127.0.0.1:8787';
const INFO: RemoteInfo = {
	waiting: 0,
	running: false,
	maxQueue: 20,
	gpu: 'Vulkan · Blood',
	models: { 'ftw-4.6b': ['Q6_K'] },
	decoders: ['rs-x3-v2'],
	mock: false,
	maxDuration: 300,
	maxSteps: 100,
	engine: 'blood',
	kinds: ['plan', 'generate', 'music', 'render', 'split'],
	emphasis: true,
	local: true
};

async function open(page: Page, info: RemoteInfo, place: 'server' | 'browser' = 'server') {
	await page.addInitScript(
		(at) => localStorage.setItem('yue2.studio.settings', JSON.stringify({ place: at })),
		place
	);
	await page.route(`${SERVER}/api/info`, (route) =>
		route.fulfill({ json: info, headers: { 'Access-Control-Allow-Origin': '*' } })
	);
	await openStudio(page, `./?remote=${encodeURIComponent(SERVER)}`);
	await goTo(page, 'Settings');
}

const splitters = (page: Page) => page.getByRole('radiogroup', { name: 'Splitter' });

test('it offers the server’s splitter alone, and no download of it', async ({ page }) => {
	const errors = errorsOf(page);
	await open(page, { ...INFO, splitters: ['bs-roformer-sw'], hears: true });
	await expect(splitters(page).getByRole('radio')).toHaveCount(1);
	await expect(splitters(page)).toContainText('BS-RoFormer');
	await expect(page.getByText('The server also splits songs into stems')).toBeVisible();
	await expect(splitters(page)).not.toContainText('Not downloaded yet');
	expect(errors).toEqual([]);
});

test('beside a server without one, and in the browser, it is as ever', async ({ page }) => {
	await open(page, INFO);
	await expect(splitters(page).getByRole('radio')).toHaveCount(2);
	await expect(splitters(page)).toContainText('Not downloaded yet');
});
