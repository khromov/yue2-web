import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import { resolveCommit } from './src/lib/commit.ts';

// The commit this build is made from, for the footer and the cloud backend's version check: ''
// without git (src/lib/commit.ts). The Dockerfile has no .git: the workflow passes GITHUB_SHA in.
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
			// A Bun server (`bun ./build`): the pages are prerendered and served as files; the cloud's
			// relay (src/routes/api, src/routes/tunnel) is all that runs on the server
			adapter: adapter({
				// The cloud backend uploads a finished song's WAV through the tunnel: 48 kHz stereo
				// 24-bit, 138 MB for the longest song it makes (MAX_DURATION_S, 480 s). A visitor's own
				// requests are held to 1 MB by the relay (src/lib/server/relay.ts).
				serverOptions: { maxRequestBodySize: 256 * 1024 * 1024 }
			})
		})
	],
	worker: { format: 'es' },
	server: {
		fs: { allow: ['.'] }
	},
	test: {
		expect: { requireAssertions: true },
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
