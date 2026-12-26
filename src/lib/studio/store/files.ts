// The studio's files (sounds, latents), by name: in the private file system (OPFS) under studio/,
// or as Blobs in IndexedDB where that is missing or refuses (a private window of Firefox or Safari,
// an older Safari that can't write from a page). A file is written once, appears whole or not at
// all, and is never changed. (When WebKit is killed at it, what was written so far appears: whoever
// reads a file looks at its length.) A browser that refused before may not now, and the other way round, so
// reading looks in both places.

import { result, transact } from './db';
import { errorName, StorageFullError } from './errors';

export const DIR = 'studio';

export interface StoredFile {
	name: string;
	/** Bytes. */
	size: number;
	/** When it was written (Date.now()). */
	modified: number;
	/**
	 * It is no file of ours, but what the browser had written so far of the one with this name:
	 * that is being written right now, or the browser died while it was.
	 */
	partOf?: string;
}

/** Chromium's name for such a part: "x.wav.crswap", "x.wav.1.crswap". Others don't show theirs. */
const PART = /(\.\d+)?\.crswap$/;

/** A file's bytes, piece by piece; called again when they have to be written a second time. */
export type Pieces = () => AsyncIterable<Uint8Array<ArrayBuffer>>;

/** The file system wouldn't, whatever the bytes were. */
class Refused extends Error {}

const refused = (e: unknown): never => {
	throw new Refused('The private file system refused.', { cause: e });
};

let folder: Promise<FileSystemDirectoryHandle> | null = null;

/** studio/ in the private file system; null where there is none. */
function directory(): Promise<FileSystemDirectoryHandle | null> {
	const storage = (globalThis.navigator as Navigator | undefined)?.storage;
	if (!storage?.getDirectory) return Promise.resolve(null);
	folder ??= storage.getDirectory().then((root) => root.getDirectoryHandle(DIR, { create: true }));
	return folder.catch(() => {
		folder = null;
		return null;
	});
}

async function writeToFolder(
	dir: FileSystemDirectoryHandle,
	name: string,
	pieces: Pieces
): Promise<number> {
	const handle = await dir.getFileHandle(name, { create: true }).catch(refused);
	let out: FileSystemWritableFileStream | undefined;
	try {
		// Missing in Safari before 26
		if (typeof handle.createWritable !== 'function') refused(new Error('createWritable'));
		out = await handle.createWritable().catch(refused);
		let size = 0;
		for await (const piece of pieces()) {
			await out.write(piece).catch(refused);
			size += piece.byteLength;
		}
		await out.close().catch(refused);
		const written = (await handle.getFile().catch(refused)).size;
		if (written !== size) refused(new Error(`${written} of ${size} bytes were written`));
		return size;
	} catch (e) {
		await out?.abort().catch(() => {});
		await dir.removeEntry(name).catch(() => {});
		throw e;
	}
}

async function writeToDatabase(name: string, pieces: Pieces): Promise<number> {
	const parts: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	for await (const piece of pieces()) {
		parts.push(piece);
		size += piece.length;
	}
	const put = (data: Blob | ArrayBuffer) =>
		transact(['files', 'file-info'], 'readwrite', async (store) => {
			const info: StoredFile = { name, size, modified: Date.now() };
			store('files').put({ name, data });
			await result(store('file-info').put(info));
		});
	try {
		await put(new Blob(parts));
	} catch (e) {
		if (e instanceof StorageFullError) throw e;
		// A private window of Safari takes no Blobs, nor gives a large one's bytes back
		const all = new Uint8Array(size);
		let at = 0;
		for (const part of parts) {
			all.set(part, at);
			at += part.length;
		}
		await put(all.buffer);
	}
	return size;
}

/** Write a file; what `pieces` throws comes out as it is, and nothing is left behind. */
export async function writeFile(name: string, pieces: Pieces): Promise<number> {
	const dir = await directory();
	if (dir) {
		try {
			return await writeToFolder(dir, name, pieces);
		} catch (e) {
			if (!(e instanceof Refused)) throw e;
			if (errorName(e.cause) === 'QuotaExceededError') throw new StorageFullError(e.cause);
			folder = null; // it may have been deleted with the site's data: ask for another next time
		}
	}
	return writeToDatabase(name, pieces);
}

/** A file to read stretches of (`slice`): nothing is loaded until then. null: not there. */
export async function openFile(name: string): Promise<Blob | null> {
	const dir = await directory();
	if (dir) {
		try {
			const file = await (await dir.getFileHandle(name)).getFile();
			// Made but never written to: the tab was closed meanwhile
			if (file.size > 0) return file;
		} catch (e) {
			if (errorName(e) !== 'NotFoundError') throw e;
		}
	}
	const row = await transact(['files'], 'readonly', (store) =>
		result<{ data: Blob | ArrayBuffer } | undefined>(store('files').get(name))
	);
	if (!row) return null;
	return row.data instanceof Blob ? row.data : new Blob([row.data]);
}

/**
 * Remove a file; one that isn't there is fine. false: it is being written, in this tab or another,
 * and stays.
 */
export async function removeFile(name: string): Promise<boolean> {
	const dir = await directory();
	try {
		await dir?.removeEntry(name);
	} catch (e) {
		if (errorName(e) === 'NoModificationAllowedError') return false;
		if (errorName(e) !== 'NotFoundError') throw e;
	}
	await transact(['files', 'file-info'], 'readwrite', async (store) => {
		store('files').delete(name);
		await result(store('file-info').delete(name));
	});
	return true;
}

export async function listFiles(): Promise<StoredFile[]> {
	const files = await transact(['file-info'], 'readonly', (store) =>
		result<StoredFile[]>(store('file-info').getAll())
	);
	const dir = await directory();
	if (!dir) return files;
	const gone = (e: unknown) => {
		if (errorName(e) !== 'NotFoundError') throw e;
	};
	const list = async () => {
		for await (const [name, handle] of dir.entries() as AsyncIterable<[string, FileSystemHandle]>) {
			if (handle.kind !== 'file') continue;
			// Another tab may remove one since the listing began, and the person the whole folder
			const file = await (handle as FileSystemFileHandle).getFile().catch(gone);
			if (!file) continue;
			const part = PART.test(name) ? { partOf: name.replace(PART, '') } : {};
			files.push({ name, size: file.size, modified: file.lastModified, ...part });
		}
	};
	await list().catch(gone);
	return files;
}
