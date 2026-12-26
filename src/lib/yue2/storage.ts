// Model file access for the engines: multi-GB files fetched from Hugging Face once, kept in the
// Origin Private File System (OPFS), then read at random offsets. Works in windows and workers.
//
//   const src = await openSource(hfUrl(file), { size: file.size, onProgress });
//   const header = await src.read(0, 1 << 20);
//
// A download writes straight into its final file, next to a `<name>.partial` marker that exists
// until every byte is in. In a worker the bytes go through a sync access handle, so they land in
// place as they arrive: a reload or a crash resumes from the bytes already on disk (HTTP Range).
// A Web Lock per file keeps two tabs (or two calls) from downloading the same file at once.
//
// Local testing without filling OPFS: set a model base override (see setModelBaseOverride in
// models.ts). Overridden URLs are read with HTTP Range requests directly and never cached.

export interface RandomAccessSource {
	readonly url: string;
	readonly size: number;
	/** Read [offset, offset + length). Throws unless exactly that many bytes come back. */
	read(offset: number, length: number): Promise<Uint8Array>;
	/** The whole file as a Blob when it is cached locally (cheap, lazily read), else null. */
	blob(): Promise<Blob | null>;
}

/** lost: the connection is; busy: the site answers with an error of its own. Both are tried again. */
export type DownloadState = 'coming' | 'lost' | 'busy';

export interface OpenOptions {
	/** Expected size in bytes; used to detect a complete cache entry and to show progress. */
	size?: number;
	/** Download progress, in bytes. */
	onProgress?: (loaded: number, total: number) => void;
	/**
	 * How a download goes that somebody watches as a step of its own (the studio's). With it, progress
	 * comes twice a second, also of what another tab is fetching; a connection that brings nothing for
	 * 10 s counts as lost; and only failures in a row, none of which got the file any further, end it.
	 */
	onState?: (state: DownloadState) => void;
	/** Awaited when this one is about to fetch, and no other tab: what it throws ends the download. */
	onTurn?: () => Promise<void>;
	signal?: AbortSignal;
	/** false = never cache, read with Range requests (default: cache unless the URL is overridden). */
	cache?: boolean;
}

const DIR = 'yue2-models';
const MARKER = '.partial';
const LEGACY_PART = '.part';
const ROOM_CHECK = 'room-check';
const REPORT_EVERY = 4 << 20;
const FLUSH_EVERY = 64 << 20;
const MAX_RETRIES = 6;
/** For a download that is watched (OpenOptions.onState), ms. */
const TELL_EVERY = 500;
const STALLED_AFTER = 10_000;

function storageManager(): StorageManager {
	if (!globalThis.navigator?.storage?.getDirectory) {
		throw new Error(
			'This browser offers no private file storage here (OPFS needs a secure https or localhost page).'
		);
	}
	return navigator.storage;
}

async function cacheDir(): Promise<FileSystemDirectoryHandle> {
	const root = await storageManager().getDirectory();
	return root.getDirectoryHandle(DIR, { create: true });
}

/** Stable, filesystem-safe cache key for a URL. */
export async function cacheKey(url: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
	const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
	const name = decodeURIComponent(url.split('/').pop() ?? 'file').replace(/[^\w.-]+/g, '_');
	return `${hex.slice(0, 16)}-${name}`;
}

async function exists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
	try {
		await dir.getFileHandle(name);
		return true;
	} catch {
		return false;
	}
}

async function fileSize(dir: FileSystemDirectoryHandle, name: string): Promise<number> {
	try {
		return (await (await dir.getFileHandle(name)).getFile()).size;
	} catch {
		return -1;
	}
}

async function remove(dir: FileSystemDirectoryHandle, name: string) {
	await dir.removeEntry(name).catch(() => {});
}

function exact(buf: Uint8Array, length: number, what: string): Uint8Array {
	if (buf.byteLength !== length) {
		throw new Error(`Short read of ${what}: got ${buf.byteLength} of ${length} bytes.`);
	}
	return buf;
}

class RangeSource implements RandomAccessSource {
	constructor(
		readonly url: string,
		readonly size: number
	) {}
	async read(offset: number, length: number): Promise<Uint8Array> {
		if (length === 0) return new Uint8Array(0);
		if (offset < 0 || offset + length > this.size)
			throw new Error(`Read past the end of ${this.url}`);
		const res = await fetch(this.url, {
			headers: { Range: `bytes=${offset}-${offset + length - 1}` }
		});
		if (res.status !== 206 && res.status !== 200)
			throw new Error(`HTTP ${res.status} reading ${this.url}`);
		const buf = new Uint8Array(await res.arrayBuffer());
		// A server that ignores Range returns the whole file
		const part = res.status === 200 ? buf.subarray(offset, offset + length) : buf;
		return exact(part, length, this.url);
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
		const buf = new Uint8Array(await this.file.slice(offset, offset + length).arrayBuffer());
		return exact(buf, length, this.url);
	}
	async blob(): Promise<Blob | null> {
		return this.file;
	}
}

class HttpError extends Error {
	constructor(
		readonly status: number,
		url: string
	) {
		super(`HTTP ${status} for ${url}`);
	}
}

/** Errors worth another attempt: network failures, 5xx, 408 and 429. */
function retryable(e: unknown): boolean {
	if (e instanceof HttpError) return e.status >= 500 || e.status === 408 || e.status === 429;
	if (e instanceof DOMException) {
		return !['QuotaExceededError', 'AbortError', 'NotAllowedError', 'SecurityError'].includes(
			e.name
		);
	}
	return e instanceof TypeError; // fetch's network error
}

function sleep(ms: number, signal?: AbortSignal) {
	return new Promise<void>((resolve, reject) => {
		const t = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(t);
				reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
			},
			{ once: true }
		);
	});
}

async function remoteSize(url: string, signal?: AbortSignal): Promise<number> {
	const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal });
	await res.body?.cancel().catch(() => {});
	if (res.status !== 206 && res.status !== 200) throw new HttpError(res.status, url);
	const range = res.headers.get('Content-Range');
	const total = range ? Number(range.split('/')[1]) : NaN;
	if (Number.isFinite(total) && total >= 0) return total;
	// A 200 means the server ignored Range, so Content-Length is the whole file
	const len = res.status === 200 ? Number(res.headers.get('Content-Length')) : NaN;
	if (Number.isFinite(len) && len >= 0) return len;
	throw new Error(`Cannot determine the size of ${url} (the server exposes no Content-Range).`);
}

type SyncHandle = {
	write(buf: Uint8Array, opts: { at: number }): number;
	truncate(size: number): void;
	getSize(): number;
	flush(): void;
	close(): void;
};

/** Writes bytes at increasing offsets of an OPFS file; in place when the context allows it. */
interface Sink {
	size(): Promise<number>;
	truncate(size: number): Promise<void>;
	write(at: number, data: Uint8Array): Promise<void>;
	flush(): Promise<void>;
	close(): Promise<void>;
}

async function openSink(handle: FileSystemFileHandle): Promise<Sink> {
	const h = handle as FileSystemFileHandle & { createSyncAccessHandle?: () => Promise<SyncHandle> };
	if (typeof h.createSyncAccessHandle === 'function' && typeof window === 'undefined') {
		const sync = await h.createSyncAccessHandle();
		return {
			size: async () => sync.getSize(),
			truncate: async (n) => sync.truncate(n),
			write: async (at, data) => {
				let done = 0;
				while (done < data.byteLength) done += sync.write(data.subarray(done), { at: at + done });
			},
			flush: async () => sync.flush(),
			close: async () => sync.close()
		};
	}
	// Window fallback: a writable stream only commits on close(), so a reload loses this session
	const size = (await handle.getFile()).size;
	const w = await handle.createWritable({ keepExistingData: true });
	return {
		size: async () => size,
		truncate: (n) => w.truncate(n),
		write: async (at, data) => {
			await w.seek(at);
			await w.write(data as Uint8Array<ArrayBuffer>);
		},
		flush: async () => {},
		close: () => w.close()
	};
}

const isFull = (e: unknown) => e instanceof DOMException && e.name === 'QuotaExceededError';
const noRoom = (cause: unknown) =>
	new Error(
		'The browser ran out of storage for the model files. Free some space (Storage…) and try again.',
		{ cause }
	);

/**
 * Throws if the browser hasn't got room for so many bytes more: it takes them and gives them back at
 * once. Its own estimate doesn't tell, as Chrome names a round figure there whatever its limit is.
 * Only a worker can do this; elsewhere, or if it fails in another way, nothing is known.
 */
export async function checkRoomFor(bytes: number): Promise<void> {
	if (typeof window !== 'undefined') return;
	const dir = await cacheDir();
	try {
		const scratch = await openSink(await dir.getFileHandle(ROOM_CHECK, { create: true }));
		try {
			await scratch.truncate(bytes);
		} finally {
			// closed, it would be written out at its full size
			await scratch.truncate(0).catch(() => {});
			await scratch.close();
		}
	} catch (e) {
		if (isFull(e)) throw noRoom(e);
	} finally {
		await remove(dir, ROOM_CHECK);
	}
}

/** Ends a request that has brought nothing for a while: a dead connection may never say so itself. */
function stallGuard(signal: AbortSignal | undefined) {
	const stalled = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	return {
		signal: signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal,
		/** Something came, or is about to. */
		alive() {
			clearTimeout(timer);
			timer = setTimeout(() => stalled.abort(), STALLED_AFTER);
		},
		end: () => clearTimeout(timer),
		/** What a request failed with, by its real name. */
		why: (e: unknown) =>
			stalled.signal.aborted ? new TypeError('Network error: nothing came any more.') : e
	};
}

/** Download url into OPFS (resuming what is on disk), then return the cached File. */
async function downloadLocked(url: string, opts: OpenOptions): Promise<File> {
	const dir = await cacheDir();
	const name = await cacheKey(url);
	const marker = name + MARKER;
	await remove(dir, name + LEGACY_PART); // left by earlier versions

	const total = opts.size ?? (await remoteSize(url, opts.signal));
	const have = await fileSize(dir, name);
	const partial = await exists(dir, marker);
	if (have === total && !partial) return (await dir.getFileHandle(name)).getFile();
	await opts.onTurn?.();

	await dir.getFileHandle(marker, { create: true });
	const handle = await dir.getFileHandle(name, { create: true });
	const sink = await openSink(handle);
	try {
		let offset = partial ? await sink.size() : 0;
		if (offset > total) offset = 0;
		await sink.truncate(offset);
		let failures = 0;
		/** A site that ignores Range sends the file from its start each time: that brings bytes for ever. */
		let furthest = offset;
		let sinceFlush = 0;
		const { onState } = opts;
		if (onState) opts.onProgress?.(offset, total);
		while (offset < total) {
			opts.signal?.throwIfAborted();
			const before = offset;
			const guard = onState && stallGuard(opts.signal);
			try {
				guard?.alive();
				const res = await fetch(url, {
					headers: { Range: `bytes=${offset}-${total - 1}` },
					signal: guard ? guard.signal : opts.signal
				});
				if (res.status === 200 && offset > 0) {
					// The server ignored Range: start over rather than append the file's head
					await res.body?.cancel().catch(() => {});
					offset = 0;
					await sink.truncate(0);
					continue;
				}
				if (res.status !== 206 && res.status !== 200) {
					await res.body?.cancel().catch(() => {});
					throw new HttpError(res.status, url);
				}
				const range = res.headers.get('Content-Range');
				if (range && !range.startsWith(`bytes ${offset}-`)) {
					await res.body?.cancel().catch(() => {});
					throw new Error(`The server sent ${range} for a request from byte ${offset}.`);
				}
				const reader = res.body!.getReader();
				let sinceReport = 0;
				let reported = 0;
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					guard?.alive();
					if (offset === before) onState?.('coming');
					if (offset + value.byteLength > total) {
						await reader.cancel().catch(() => {});
						throw new Error(`${url} is larger than the expected ${total} bytes.`);
					}
					await sink.write(offset, value);
					offset += value.byteLength;
					sinceReport += value.byteLength;
					sinceFlush += value.byteLength;
					if (sinceFlush >= FLUSH_EVERY) {
						sinceFlush = 0;
						await sink.flush();
					}
					const due = onState && performance.now() - reported >= TELL_EVERY;
					if (due || sinceReport >= REPORT_EVERY || offset === total) {
						sinceReport = 0;
						reported = performance.now();
						opts.onProgress?.(offset, total);
					}
				}
				if (offset > (onState ? furthest : before)) failures = 0;
				else if (++failures > MAX_RETRIES) throw new Error(`${url} stopped sending data.`);
			} catch (thrown) {
				if (opts.signal?.aborted) throw opts.signal.reason;
				const e = guard ? guard.why(thrown) : thrown;
				if (isFull(e)) throw noRoom(thrown);
				if (onState && offset > before) opts.onProgress?.(offset, total);
				if (onState && offset > furthest) failures = 0;
				if (!retryable(e) || ++failures > MAX_RETRIES) throw e;
				onState?.(e instanceof HttpError ? 'busy' : 'lost');
				await sleep(1000 * failures, opts.signal);
			} finally {
				guard?.end();
				furthest = Math.max(furthest, offset);
			}
		}
		await sink.flush();
	} finally {
		await sink.close();
	}
	if ((await fileSize(dir, name)) !== total)
		throw new Error(`The download of ${url} is incomplete.`);
	await remove(dir, marker);
	opts.onProgress?.(total, total);
	return (await dir.getFileHandle(name)).getFile();
}

type Opener = (url: string, opts: OpenOptions) => Promise<RandomAccessSource>;
let opener: Opener | null = null;

/**
 * Open model files another way than OPFS: the remote server (backend/) keeps them in a folder on
 * its disk. Every openSource() call goes to `fn` from then on.
 */
export function setSourceOpener(fn: Opener | null) {
	opener = fn;
}

/**
 * Until it is this one's turn at a file, another tab is at it: reports how far that has come, and
 * whether it still comes. Returns what ends it.
 */
function watchOther(url: string, { size, onState, onProgress }: OpenOptions): () => void {
	if (!onState || size === undefined) return () => {};
	let over = false;
	let seen: { here: number; since: number } | null = null;
	const look = (here: number) => {
		if (over) return;
		const now = performance.now();
		if (here !== seen?.here) {
			if (seen) onState('coming');
			seen = { here, since: now };
		}
		// 0 may also be that the browser doesn't tell while the file is written
		else if (here && now - seen.since >= STALLED_AFTER) onState('lost');
		onProgress?.(here, size);
	};
	const timer = setInterval(() => {
		void bytesHere(url, size).then(look, () => {});
	}, TELL_EVERY);
	return () => {
		over = true;
		clearInterval(timer);
	};
}

const inflight = new Map<string, Promise<File>>();

/** One download per URL at a time: per context with a map, across tabs with a Web Lock. */
function download(url: string, opts: OpenOptions): Promise<File> {
	let p = inflight.get(url);
	if (!p) {
		const run = async () => {
			const locks = (globalThis.navigator as Navigator | undefined)?.locks;
			if (!locks) return downloadLocked(url, opts);
			const key = await cacheKey(url);
			const stopWatching = watchOther(url, opts);
			return locks
				.request(`yue2-download:${key}`, { signal: opts.signal }, () => {
					stopWatching();
					return downloadLocked(url, opts);
				})
				.finally(stopWatching);
		};
		p = run().finally(() => inflight.delete(url));
		inflight.set(url, p);
	}
	return p;
}

/** Open a model file for random access, downloading it into the cache first if needed. */
export async function openSource(url: string, opts: OpenOptions = {}): Promise<RandomAccessSource> {
	if (opener) return opener(url, opts);
	const { isOverridden } = await import('./models');
	const useCache = opts.cache ?? !isOverridden(url);
	if (!useCache) {
		const size = opts.size ?? (await remoteSize(url, opts.signal));
		return new RangeSource(url, size);
	}
	return new FileSource(url, await download(url, opts));
}

export interface CachedEntry {
	name: string;
	size: number;
	partial: boolean;
}

export async function listCached(): Promise<CachedEntry[]> {
	const dir = await cacheDir();
	const files = new Map<string, number>();
	const markers = new Set<string>();
	for await (const [name, handle] of dir.entries() as AsyncIterable<[string, FileSystemHandle]>) {
		if (handle.kind !== 'file') continue;
		if (name.endsWith(MARKER)) markers.add(name.slice(0, -MARKER.length));
		else files.set(name, (await (handle as FileSystemFileHandle).getFile()).size);
	}
	return [...files].map(([name, size]) => ({
		name,
		size,
		partial: markers.has(name) || name.endsWith(LEGACY_PART)
	}));
}

export async function isCached(url: string, size: number): Promise<boolean> {
	const dir = await cacheDir();
	const name = await cacheKey(url);
	return (await fileSize(dir, name)) === size && !(await exists(dir, name + MARKER));
}

/** Bytes of a file that are here already: all of it, or what a stopped download goes on from. */
export async function bytesHere(url: string, size: number): Promise<number> {
	const dir = await cacheDir();
	const name = await cacheKey(url);
	const have = await fileSize(dir, name);
	if (have === size) return size;
	return have > 0 && have < size && (await exists(dir, name + MARKER)) ? have : 0;
}

export async function deleteCached(name: string): Promise<void> {
	const dir = await cacheDir();
	await dir.removeEntry(name);
	await remove(dir, name + MARKER);
}

export async function clearCache(): Promise<void> {
	const root = await storageManager().getDirectory();
	await root.removeEntry(DIR, { recursive: true });
}
