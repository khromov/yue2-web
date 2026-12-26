// How much room the site takes and has, for Settings and before something large is made.

import { storeSizes, type StoreSizes } from './assets';

export interface StorageInfo {
	/**
	 * Bytes the whole site takes, the models and the old page's takes too, and what the browser
	 * would let it have; both as the browser estimates them. null: it doesn't say. WebKit says
	 * many times too much after files were written, until it is started again (50 GB for 0.7): a
	 * meter is better off with `studio` and the models' own sizes, and nothing is refused by it.
	 */
	usage: number | null;
	quota: number | null;
	/** Whether the browser promised not to clear it by itself; null: it doesn't say. */
	persistent: boolean | null;
	/** Bytes of the studio's own files. */
	studio: StoreSizes;
}

const storage = () => (globalThis.navigator as Navigator | undefined)?.storage;

export async function storageInfo(): Promise<StorageInfo> {
	const s = storage();
	// A private window may reject instead of answering
	const [room, persistent, studio] = await Promise.all([
		s?.estimate?.().catch(() => null),
		s?.persisted?.().catch(() => null),
		storeSizes()
	]);
	return {
		usage: room?.usage ?? null,
		quota: room?.quota ?? null,
		persistent: persistent ?? null,
		studio
	};
}

/**
 * Ask the browser to keep the site's data until the person deletes it; without that, Safari may
 * clear it after a week without a visit. Resolves to whether it will. Firefox asks the person and
 * resolves only once they answer: ask when they made something worth keeping, and wait for
 * nothing.
 */
export async function askToPersist(): Promise<boolean> {
	try {
		const s = storage();
		return (await s?.persisted?.()) || (await s?.persist?.()) || false;
	} catch {
		return false;
	}
}
