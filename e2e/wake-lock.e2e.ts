// The screen stays on while a song is made (src/lib/ui/wake-lock.ts). The Screen Wake Lock API
// is a stand-in here, which logs its calls: a headless browser may refuse the real one.
import { expect, test, type Page } from '@playwright/test';
import { started } from './started';

declare global {
	interface Window {
		__wakeLog: string[];
	}
}

const wakeLog = (page: Page) => page.evaluate(() => window.__wakeLog);

test('the screen is kept on during a run, and let go after it', async ({ page }) => {
	test.setTimeout(180_000);
	await page.addInitScript(() => {
		const log: string[] = [];
		window.__wakeLog = log;
		Object.defineProperty(navigator, 'wakeLock', {
			configurable: true,
			value: {
				async request(type: string) {
					log.push(`request ${type}`);
					const sentinel = Object.assign(new EventTarget(), {
						type,
						released: false,
						async release() {
							if (sentinel.released) return;
							sentinel.released = true;
							log.push('release');
							sentinel.dispatchEvent(new Event('release'));
						}
					});
					return sentinel;
				}
			}
		});
	});

	await page.goto('/quick?mock');
	await started(page);
	expect(await wakeLog(page)).toEqual([]);

	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	await expect.poll(() => wakeLog(page)).toEqual(['request screen', 'release']);
});
