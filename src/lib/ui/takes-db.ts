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
}

const DB = 'yue2-web';
const STORE = 'takes';

function open(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB, 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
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
		const t = db.transaction(STORE, mode);
		const req = fn(t.objectStore(STORE));
		t.oncomplete = () => {
			db.close();
			resolve(req.result);
		};
		t.onerror = () => {
			db.close();
			reject(new Error(t.error?.message ?? 'IndexedDB transaction failed'));
		};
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
