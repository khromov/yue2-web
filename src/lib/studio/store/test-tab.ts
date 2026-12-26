// Tabs for the store's tests: each a fresh set of its modules (their caches, connections and open
// projects) on one TestStorage.

import { vi } from 'vitest';
import type { TestStorage } from './test-storage';

export async function tab(storage: TestStorage) {
	for (const [name, value] of Object.entries(storage.globals)) vi.stubGlobal(name, value);
	vi.resetModules();
	return {
		assets: await import('./assets'),
		db: await import('./db'),
		files: await import('./files'),
		file: await import('./file'),
		info: await import('./storage-info'),
		locks: await import('./locks'),
		projects: await import('./projects'),
		sweep: await import('./sweep')
	};
}

export type Tab = Awaited<ReturnType<typeof tab>>;
