import { defineConfig } from '@playwright/test';

/** The key the cloud tests' stand-in backend connects to the second site with. */
export const E2E_BACKEND_TOKEN = 'e2e-backend';

export default defineConfig({
	// Started in this order, one after the other: the production build (adapter-bun), served twice
	webServer: [
		{
			// No BACKEND_TOKEN: no backend can connect, the cloud stays offline (greyed out)
			command: 'bun run build && bun ./build',
			env: { PORT: '4173', ORIGIN: 'http://localhost:4173' },
			port: 4173
		},
		{
			// The cloud's tests (e2e/remote.e2e.ts): their own site, which their stand-in backend
			// connects to, so that no other test's page finds the cloud online
			command: 'bun ./build',
			env: { PORT: '4175', ORIGIN: 'http://localhost:4175', BACKEND_TOKEN: E2E_BACKEND_TOKEN },
			port: 4175
		}
	],
	// The tests find controls by their English names: English whatever the OS language
	// (e2e/i18n.e2e.ts sets other locales per test). Every project extends this.
	use: { baseURL: 'http://localhost:4173', locale: 'en-US' },
	testMatch: '**/*.e2e.{ts,js}',
	projects: [
		{ name: 'root', testIgnore: '**/e2e/remote.e2e.ts' },
		{
			name: 'cloud',
			use: { baseURL: 'http://localhost:4175' },
			testMatch: '**/e2e/remote.e2e.ts'
		},
		{
			// Firefox restores form values on a reload, and hydration keeps a restored value: the
			// reset, the prerendered page and the languages there too
			name: 'firefox',
			use: { browserName: 'firefox' },
			testMatch: ['**/e2e/reset-settings.e2e.ts', '**/e2e/ssr.e2e.ts', '**/e2e/i18n.e2e.ts']
		}
	]
});
