import { defineConfig } from 'vitest/config';

// The server's program end to end (backend/test), with a stand-in for the engine. `bun run test:server` builds it first. Its parts
// have their tests beside them, in Blood.
export default defineConfig({
	test: {
		root: import.meta.dirname,
		include: ['test/**/*.test.ts'],
		environment: 'node',
		expect: { requireAssertions: true },
		testTimeout: 30_000,
		hookTimeout: 60_000
	}
});
