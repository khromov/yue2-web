// Quick song on a server that runs the Blood engine: what the engine's licence asks every page that
// offers it to show (blood/LICENSE-ADDITIONAL-TERMS.md).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { RemoteInfo } from '../src/lib/remote/protocol';
import { started } from './started';

const SERVER = 'http://127.0.0.1:8787';
const ATTRIBUTION =
	'Based on Ruach Studio by Viktor Zhuromskyy · https://github.com/igrbible/Ruach_Studio · GNU AGPL v3 or later';

async function open(page: Page, engine: RemoteInfo['engine']) {
	const json: RemoteInfo = {
		waiting: 0,
		running: false,
		maxQueue: 20,
		gpu: 'Test GPU',
		models: { 'ftw-4.6b': ['Q6_K'] },
		decoders: ['rs-x3-v1'],
		mock: false,
		maxDuration: 300,
		maxSteps: 100,
		engine
	};
	await page.route(`${SERVER}/api/info`, (route) =>
		route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } })
	);
	const told = page.waitForResponse(`${SERVER}/api/info`);
	await page.goto(`./quick?mock&remote=${encodeURIComponent(SERVER)}`);
	await started(page);
	await page.getByRole('radio', { name: /Remote server/ }).click();
	await told;
}

test('the credit of the Blood engine stands on the page that offers it', async ({ page }) => {
	expect(readFileSync('blood/LICENSE-ADDITIONAL-TERMS.md', 'utf8')).toContain(ATTRIBUTION);
	await open(page, 'blood');
	const footer = page.getByRole('contentinfo');
	await expect(footer.getByText(ATTRIBUTION)).toBeVisible();
	await expect(footer.getByText('is a modified version')).toBeVisible();
	await expect(footer.getByRole('link', { name: 'Its source code' })).toHaveAttribute(
		'href',
		/\/tree\/main\/blood$/
	);
});

test('and not where the server doesn’t say that it is that engine', async ({ page }) => {
	await open(page, undefined);
	const footer = page.getByRole('contentinfo');
	await expect(footer.getByText('YuE2-3B')).toBeVisible();
	await expect(footer.getByText('Based on Ruach Studio')).toHaveCount(0);
});
