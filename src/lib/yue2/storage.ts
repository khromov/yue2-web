// Model file access for the engines: multi-GB files fetched from Hugging Face once, kept in the
// Origin Private File System (OPFS), then read at random offsets. Works in windows and workers.
//
//   const src = await openSource(hfUrl(file), { size: file.size, onProgress });
//   const header = await src.read(0, 1 << 20);
//
// Downloads resume after an interruption (HTTP Range from the bytes already on disk).
//
// Local testing without filling OPFS: set a model base override (see setModelBaseOverride in
// models.ts). Overridden URLs are read with HTTP Range requests directly and never cached.

export interface RandomAccessSource {
	readonly url: string;
	readonly size: number;
	/** Read [offset, offset + length). */
	read(offset: number, length: number): Promise<Uint8Array>;
	/** The whole file as a Blob when it is cached locally (cheap, lazily read), else null. */
	blob(): Promise<Blob | null>;
}

export interface OpenOptions {
	/** Expected size in bytes; used to detect a complete cache entry and to show progress. */
	size?: number;
	/** Download progress, in bytes. */
	onProgress?: (loaded: number, total: number) => void;
	signal?: AbortSignal;
	/** false = never cache, read with Range requests (default: cache unless the URL is overridden). */
	cache?: boolean;
}

const DIR = 'yue2-models';
const CHUNK_LOG_INTERVAL = 4 << 20;

async function cacheDir(): Promise<FileSystemDirectoryHandle> {
	const root = await navigator.storage.getDirectory();
	return root.getDirectoryHandle(DIR, { create: true });
}

/** Stable, filesystem-safe cache key for a URL. */
export async function cacheKey(url: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
	const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
	const name = decodeURIComponent(url.split('/').pop() ?? 'file').replace(/[^\w.-]+/g, '_');
	return `${hex.slice(0, 16)}-${name}`;
}

async function fileSize(dir: FileSystemDirectoryHandle, name: string): Promise<number> {
	try {
		const h = await dir.getFileHandle(name);
		return (await h.getFile()).size;
	} catch {
		return -1;
	}
}

class RangeSource implements RandomAccessSource {
	constructor(
		readonly url: string,
		readonly size: number
	) {}
	async read(offset: number, length: number): Promise<Uint8Array> {
		if (length === 0) return new Uint8Array(0);
		const res = await fetch(this.url, {
			headers: { Range: `bytes=${offset}-${offset + length - 1}` }
		});
		if (res.status !== 206 && res.status !== 200)
			throw new Error(`${res.status} reading ${this.url}`);
		const buf = new Uint8Array(await res.arrayBuffer());
		// A server that ignores Range returns the whole file
		return res.status === 200 ? buf.subarray(offset, offset + length) : buf;
	}
	async blob(): Promise<Blob | null> {
		return null;
	}
}

class FileSource implements RandomAccessSource {
	constructor(
		readonly url: string,
		private file: File
	) {}
	get size() {
		return this.file.size;
	}
	async read(offset: number, length: number): Promise<Uint8Array> {
		return new Uint8Array(await this.file.slice(offset, offset + length).arrayBuffer());
	}
	async blob(): Promise<Blob | null> {
		return this.file;
	}
}

async function remoteSize(url: string, signal?: AbortSignal): Promise<number> {
	const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal });
	const range = res.headers.get('Content-Range');
	await res.body?.cancel();
	if (range) return Number(range.split('/')[1]);
	const len = res.headers.get('Content-Length');
	if (len) return Number(len);
	throw new Error(`Cannot determine the size of ${url}`);
}

/** Download url into OPFS (resuming a partial file), then return the cached File. */
async function download(url: string, opts: OpenOptions): Promise<File> {
	const dir = await cacheDir();
	const name = await cacheKey(url);
	const partName = name + '.part';
	const total = opts.size ?? (await remoteSize(url, opts.signal));

	const have = await fileSize(dir, name);
	if (have === total) return (await dir.getFileHandle(name)).getFile();
	if (have >= 0) await dir.removeEntry(name); // wrong size: stale or corrupt

	let offset = Math.max(0, await fileSize(dir, partName));
	if (offset > total) offset = 0;
	const part = await dir.getFileHandle(partName, { create: true });
	const writable = await part.createWritable({ keepExistingData: offset > 0 });
	try {
		if (offset > 0) await writable.seek(offset);
		else await writable.truncate(0);
		let retries = 0;
		while (offset < total) {
			try {
				const res = await fetch(url, {
					headers: { Range: `bytes=${offset}-${total - 1}` },
					signal: opts.signal
				});
				if (res.status !== 206 && !(res.status === 200 && offset === 0)) {
					throw new Error(`HTTP ${res.status} for ${url}`);
				}
				const reader = res.body!.getReader();
				let sinceReport = 0;
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					await writable.write(value);
					offset += value.byteLength;
					sinceReport += value.byteLength;
					if (sinceReport >= CHUNK_LOG_INTERVAL || offset === total) {
						sinceReport = 0;
						opts.onProgress?.(offset, total);
					}
				}
				retries = 0;
			} catch (e) {
				if (opts.signal?.aborted || ++retries > 5) throw e;
				await new Promise((r) => setTimeout(r, 1000 * retries));
			}
		}
		await writable.close();
	} catch (e) {
		await writable.close().catch(() => {});
		throw e;
	}
	// OPFS has no rename for file handles in every browser: move() where available, else copy.
	const partHandle = part as FileSystemFileHandle & {
		move?: (dir: FileSystemDirectoryHandle, name: string) => Promise<void>;
	};
	if (partHandle.move) {
		await partHandle.move(dir, name);
	} else {
		const dst = await (await dir.getFileHandle(name, { create: true })).createWritable();
		await (await part.getFile()).stream().pipeTo(dst);
		await dir.removeEntry(partName);
	}
	opts.onProgress?.(total, total);
	return (await dir.getFileHandle(name)).getFile();
}

/** Open a model file for random access, downloading it into the cache first if needed. */
export async function openSource(url: string, opts: OpenOptions = {}): Promise<RandomAccessSource> {
	const { isOverridden } = await import('./models');
	const useCache = opts.cache ?? !isOverridden(url);
	if (!useCache) {
		const size = opts.size ?? (await remoteSize(url, opts.signal));
		return new RangeSource(url, size);
	}
	if (navigator.storage.persist) await navigator.storage.persist().catch(() => false);
	return new FileSource(url, await download(url, opts));
}

export interface CachedEntry {
	name: string;
	size: number;
	partial: boolean;
}

export async function listCached(): Promise<CachedEntry[]> {
	const dir = await cacheDir();
	const out: CachedEntry[] = [];
	for await (const [name, handle] of dir.entries() as AsyncIterable<[string, FileSystemHandle]>) {
		if (handle.kind !== 'file') continue;
		const file = await (handle as FileSystemFileHandle).getFile();
		out.push({ name, size: file.size, partial: name.endsWith('.part') });
	}
	return out;
}

export async function isCached(url: string, size: number): Promise<boolean> {
	return (await fileSize(await cacheDir(), await cacheKey(url))) === size;
}

export async function deleteCached(name: string): Promise<void> {
	await (await cacheDir()).removeEntry(name);
}

export async function clearCache(): Promise<void> {
	const root = await navigator.storage.getDirectory();
	await root.removeEntry(DIR, { recursive: true });
}
