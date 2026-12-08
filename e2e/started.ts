// The page is prerendered: its controls are on screen before the app has started, and until then
// a click does nothing. The app marks <html data-ready> once it has hydrated the page and shows
// the visitor's language and saved settings (src/lib/ui/hold.ts): wait for it before using them.
import type { Page } from '@playwright/test';

export async function started(page: Page) {
	await page.locator('html[data-ready]').waitFor({ state: 'attached' });
}
