import { defineConfig } from '@playwright/test';

export default defineConfig({
	// Started in this order, one after the other
	webServer: [
		{
			// The production build (GitHub Pages: BASE_PATH=/yue2-web), served as GitHub Pages
			// serves it; moved out of build/ before the next server builds
			command: 'npm run build && node e2e/static-server.ts build /yue2-web 4174',
			env: { BASE_PATH: '/yue2-web' },
			port: 4174
		},
		{ command: 'npm run build && npm run preview -- --port 4173', port: 4173 }
	],
	use: { baseURL: 'http://localhost:4173' },
	testMatch: '**/*.e2e.{ts,js}',
	projects: [
		{ name: 'root' },
		{
			// The service worker under the production base path
			name: 'base-path',
			use: { baseURL: 'http://localhost:4174/yue2-web/' },
			testMatch: '**/e2e/offline.e2e.ts'
		}
	]
});
