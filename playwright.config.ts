import { defineConfig } from '@playwright/test';

export default defineConfig({
	// Started in this order, one after the other
	webServer: [
		{
			// The production build (GitHub Pages: BASE_PATH=/yue2-web), served as GitHub Pages
			// serves it; moved out of build/ before the next server builds
			command: 'bun run build && bun e2e/static-server.ts build /yue2-web 4174',
			env: { BASE_PATH: '/yue2-web' },
			port: 4174
		},
		{ command: 'bun run build && bun run preview --port 4173', port: 4173 }
	],
	// The tests find controls by their English names: English whatever the OS language
	// (e2e/i18n.e2e.ts sets other locales per test). Every project extends this.
	use: { baseURL: 'http://localhost:4173', locale: 'en-US' },
	testMatch: '**/*.e2e.{ts,js}',
	projects: [
		{ name: 'root' },
		{
			// The service worker, the front page and its share links under the production base path
			name: 'base-path',
			use: { baseURL: 'http://localhost:4174/yue2-web/' },
			testMatch: ['**/e2e/offline.e2e.ts', '**/e2e/front.e2e.ts']
		},
		{
			// Firefox restores form values on a reload, and hydration keeps a restored value: the
			// reset, the prerendered pages and the languages there too
			name: 'firefox',
			use: { browserName: 'firefox' },
			testMatch: [
				'**/e2e/reset-settings.e2e.ts',
				'**/e2e/ssr.e2e.ts',
				'**/e2e/front.e2e.ts',
				'**/e2e/i18n.e2e.ts',
				'**/e2e/studio-languages.e2e.ts'
			]
		}
	]
});
