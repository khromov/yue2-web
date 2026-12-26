// The studio's IndexedDB, 'yue2-studio' (the old page's takes are in 'yue2-web', which nothing
// here touches). What its stores hold:
//   projects   whole projects (projects.ts), by id
//   summaries  what the list of projects shows and the number of the last save, by id; always
//              written in one transaction with the project
//   files      sounds and latents where the private file system isn't to be had (files.ts), by name
//   file-info  their sizes and dates, so that listing them doesn't read them

import { errorName, storageError } from './errors';

const DB = 'yue2-studio';
const DB_VERSION = 1;

const STORES = { projects: 'id', summaries: 'id', files: 'name', 'file-info': 'name' } as const;
export type StoreName = keyof typeof STORES;

let connection: Promise<IDBDatabase> | null = null;

function connect(): Promise<IDBDatabase> {
	connection ??= new Promise<IDBDatabase>((resolve, reject) => {
		if (!globalThis.indexedDB) throw new Error('This browser offers no storage here (IndexedDB).');
		const req = indexedDB.open(DB, DB_VERSION);
		req.onupgradeneeded = () => {
			for (const [name, keyPath] of Object.entries(STORES)) {
				if (!req.result.objectStoreNames.contains(name))
					req.result.createObjectStore(name, { keyPath });
			}
		};
		req.onerror = () => reject(req.error ?? new Error('IndexedDB is unavailable'));
		req.onsuccess = () => {
			const db = req.result;
			// A tab with a later version of the app wants to upgrade: let it
			db.onversionchange = () => {
				db.close();
				connection = null;
			};
			db.onclose = () => (connection = null);
			resolve(db);
		};
	}).catch((e: unknown) => {
		connection = null;
		throw e;
	});
	return connection;
}

/** An IDBRequest of whatever it resolves to. */
interface AnyRequest {
	readonly result: unknown;
	readonly error: DOMException | null;
	onsuccess: unknown;
	onerror: unknown;
}

/** A request's result; inside `transact` only. */
export function result<T>(req: AnyRequest): Promise<T> {
	return new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result as T);
		req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
	});
}

/**
 * Run `body` in one transaction: all of it is stored, or nothing when it throws. The body may
 * await `result(...)` and nothing else (the transaction would end meanwhile).
 */
export async function transact<T>(
	stores: StoreName[],
	mode: IDBTransactionMode,
	body: (store: (name: StoreName) => IDBObjectStore) => Promise<T>
): Promise<T> {
	let t: IDBTransaction;
	try {
		t = (await connect()).transaction(stores, mode);
	} catch (e) {
		// The browser closed the connection under us: open another, once
		if (errorName(e) !== 'InvalidStateError') throw e;
		connection = null;
		t = (await connect()).transaction(stores, mode);
	}
	return new Promise<T>((resolve, reject) => {
		let value: T;
		let failure: unknown;
		t.oncomplete = () => resolve(value);
		// A commit that fails (out of room) fires abort alone
		t.onabort = () =>
			reject(storageError(failure ?? t.error ?? new Error('IndexedDB transaction aborted')));
		body((name) => t.objectStore(name)).then(
			(v) => (value = v),
			(e: unknown) => {
				failure = e;
				try {
					t.abort();
				} catch {
					// It ended by itself, and its own event has settled the promise or this will
					reject(storageError(e));
				}
			}
		);
	});
}
