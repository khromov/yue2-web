import { defineConfig } from '@playwright/test';

export default defineConfig({
	webServer: { command: 'npm run build && npm run preview -- --port 4173', port: 4173 },
	// The tests find controls by their English names: English whatever the OS language
	// (e2e/i18n.e2e.ts sets other locales per test)
	use: { baseURL: 'http://localhost:4173', locale: 'en-US' },
	testMatch: '**/*.e2e.{ts,js}'
});
