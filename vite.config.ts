import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { resolveCommit } from './src/lib/commit.ts';

// GitHub Pages serves the site from /<repo>; the deploy workflow sets BASE_PATH.
const base = (process.env.BASE_PATH ?? '') as '' | `/${string}`;

// The commit this build is made from, for the footer: '' without git (src/lib/commit.ts)
const commit = resolveCommit(
	() =>
		execFileSync('git', ['rev-parse', 'HEAD'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		}),
	process.env.GITHUB_SHA
);

export default defineConfig({
	define: { __BUILD_COMMIT__: JSON.stringify(commit) },
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// GitHub Pages serves 404.html for any URL without a file: SvelteKit renders a fallback
			// without SSR (an empty shell), and the client router shows that URL's page or the 404
			adapter: adapter({ fallback: '404.html' }),
			paths: { base }
		})
	],
	worker: { format: 'es' },
	server: {
		fs: { allow: ['.'] }
	},
	test: {
		expect: { requireAssertions: true },
		// Many tests run real signal processing: seconds here, up to four times that on CI's machine.
		// The limit is for a test that hangs.
		testTimeout: 60_000,
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
