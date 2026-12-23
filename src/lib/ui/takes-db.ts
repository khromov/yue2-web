// Finished takes survive a reload: metadata and the WAV live in IndexedDB.

import type { Selection, StageTiming } from '../yue2/pipeline';
import type { GenerateRequest } from '../yue2/request';

export interface Take {
	id: string;
	createdAt: number;
	selection: Selection;
	/** The request as run (seeds resolved). */
	request: GenerateRequest;
	score: string;
	/** The score's exact token ids (a re-render reuses them instead of re-encoding the text). */
	abcIds?: number[];
	/** Music tokens, codec values. */
	tokens: number[];
	lmSeed: number;
	seed: number;
	frames: number;
	seconds: number;
	truncated: boolean;
	timings: Partial<Record<string, StageTiming>>;
	/** Total wall time of the run in ms. */
	totalMs: number;
	wav: Blob;
	/** "New take" of an earlier one: same music, another sound seed. */
	parent?: string;
	/** Made on the remote server, not on this device: its timings are the server's. */
	remote?: boolean;
	/**
	 * A new take's: what wrote the music it replays (its first take's own run), which may differ
	 * from what made its sound (src/lib/ui/share.ts); null: music a share link carried, written
	 * elsewhere. Absent on other takes, and on new takes from before it was kept.
	 */
	music?: MusicOrigin | null;
}

/** What wrote a take's music tokens. */
export interface MusicOrigin {
	selection: Selection;
	/** WebGPU · GGUF's fast mode (other engines: undefined). */
	fast?: boolean;
	/** On the remote server. */
	remote: boolean;
}

const DB = 'yue2-web';
const STORE = 'takes';

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
		req.onblocked = () => reject(new Error('The takes database is open in an older tab.'));
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(new Error(req.error?.message ?? 'IndexedDB is unavailable'));
	});
}

async function tx<T>(
	mode: IDBTransactionMode,
	fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await open();
	return new Promise<T>((resolve, reject) => {
		const fail = (what: string) => {
			db.close();
			reject(new Error(t?.error?.message || what));
		};
		let t: IDBTransaction | undefined;
		try {
			t = db.transaction(STORE, mode);
			const req = fn(t.objectStore(STORE));
			t.oncomplete = () => {
				db.close();
				resolve(req.result);
			};
			t.onerror = () => fail('IndexedDB transaction failed');
			// A commit that fails (e.g. QuotaExceededError) may only fire abort
			t.onabort = () => fail('IndexedDB transaction aborted (out of storage?)');
		} catch (e) {
			db.close();
			reject(e instanceof Error ? e : new Error(String(e)));
		}
	});
}

export async function loadTakes(): Promise<Take[]> {
	try {
		const all = await tx<Take[]>('readonly', (s) => s.getAll() as IDBRequest<Take[]>);
		return all.sort((a, b) => b.createdAt - a.createdAt);
	} catch {
		return [];
	}
}

export async function saveTake(take: Take): Promise<void> {
	await tx('readwrite', (s) => s.put(take));
}

export async function deleteTake(id: string): Promise<void> {
	await tx('readwrite', (s) => s.delete(id));
}
