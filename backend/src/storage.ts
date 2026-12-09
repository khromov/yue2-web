// Model files on the server's disk: the counterpart of the page's OPFS cache
// (src/lib/yue2/storage.ts), installed with setSourceOpener(). Files live in MODELS_DIR as
// <repo>/<path>, the layout of a local mirror, so a folder of files can be mounted as it is.
// A download writes into its final file next to a `<name>.partial` marker and resumes with HTTP
// Range after a failure or a restart. One download per file at a time; a caller that gives up
// (a cancelled job) stops waiting, but the download goes on: the server needs the file anyway.

import { createHash } from 'node:crypto';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { OpenOptions, RandomAccessSource } from '../../src/lib/yue2/storage';

const MARKER = '.partial';
const REPORT_EVERY = 8 << 20;
const SYNC_EVERY = 256 << 20;
const MAX_RETRIES = 6;

class DiskSource implements RandomAccessSource {
	constructor(
		readonly url: string,
		private path: string,
		readonly size: number
	) {}
	async read(offset: number, length: number): Promise<Uint8Array> {
		if (length === 0) return new Uint8Array(0);
		if (offset < 0 || offset + length > this.size)
			throw new Error(`Read past the end of ${this.url}`);
		const buf = new Uint8Array(
			await Bun.file(this.path)
				.slice(offset, offset + length)
				.arrayBuffer()
		);
		if (buf.byteLength !== length)
			throw new Error(`Short read of ${this.url}: got ${buf.byteLength} of ${length} bytes.`);
		return buf;
	}
	async blob(): Promise<Blob | null> {
		return Bun.file(this.path);
	}
}

/** Where a model URL lives under `dir`: <repo>/<path> for Hugging Face and mirror URLs. */
export function localPath(dir: string, url: string, mirror: string | null): string {
	let rel: string | null = null;
	if (mirror && url.startsWith(mirror + '/')) rel = url.slice(mirror.length + 1);
	else {
		const u = new URL(url);
		const m =
			u.hostname === 'huggingface.co' &&
			u.pathname.match(/^\/([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/);
		if (m) rel = `${m[1]}/${m[2]}`;
	}
	if (rel) rel = decodeURIComponent(rel);
	else {
		const hash = createHash('sha256').update(url).digest('hex').slice(0, 16);
		const name = decodeURIComponent(url.split('/').pop() ?? 'file').replace(/[^\w.-]+/g, '_');
		rel = `other/${hash}-${name}`;
	}
	const root = resolve(dir);
	const path = resolve(root, rel);
	if (!path.startsWith(root + sep))
		throw new Error(`Refusing a model path outside ${root}: ${rel}`);
	return path;
}

async function fileSize(path: string): Promise<number> {
	try {
		return (await stat(path)).size;
	} catch {
		return -1;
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

function retryable(e: unknown): boolean {
	if (e instanceof HttpError) return e.status >= 500 || e.status === 408 || e.status === 429;
	return (
		e instanceof TypeError || (e instanceof Error && /ECONNRESET|socket|network/i.test(e.message))
	);
}

async function remoteSize(url: string): Promise<number> {
	const res = await fetch(url, { headers: { Range: 'bytes=0-0' } });
	await res.body?.cancel().catch(() => {});
	if (res.status !== 206 && res.status !== 200) throw new HttpError(res.status, url);
	const total = Number(res.headers.get('Content-Range')?.split('/')[1]);
	if (Number.isFinite(total) && total >= 0) return total;
	const len = res.status === 200 ? Number(res.headers.get('Content-Length')) : NaN;
	if (Number.isFinite(len) && len >= 0) return len;
	throw new Error(`Cannot determine the size of ${url}.`);
}

type Progress = (loaded: number, total: number) => void;

async function download(url: string, path: string, size: number, report: Progress) {
	const marker = path + MARKER;
	await mkdir(dirname(path), { recursive: true });
	const have = await fileSize(path);
	const partial = await Bun.file(marker).exists();
	if (have === size && !partial) return;
	await Bun.write(marker, '');
	const fh = await open(path, have >= 0 ? 'r+' : 'w+');
	try {
		let offset = partial && have > 0 && have <= size ? have : 0;
		await fh.truncate(offset);
		let failures = 0;
		let sinceReport = 0;
		let sinceSync = 0;
		while (offset < size) {
			const before = offset;
			try {
				const res = await fetch(url, { headers: { Range: `bytes=${offset}-${size - 1}` } });
				if (res.status === 200 && offset > 0) {
					// the server ignored Range: start over rather than append the file's head
					await res.body?.cancel().catch(() => {});
					offset = 0;
					await fh.truncate(0);
					continue;
				}
				if (res.status !== 206 && res.status !== 200) {
					await res.body?.cancel().catch(() => {});
					throw new HttpError(res.status, url);
				}
				const reader = res.body!.getReader();
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					if (offset + value.byteLength > size) {
						await reader.cancel().catch(() => {});
						throw new Error(`${url} is larger than the expected ${size} bytes.`);
					}
					let written = 0;
					while (written < value.byteLength) {
						const { bytesWritten } = await fh.write(
							value,
							written,
							value.byteLength - written,
							offset + written
						);
						written += bytesWritten;
					}
					offset += value.byteLength;
					sinceReport += value.byteLength;
					sinceSync += value.byteLength;
					// on disk before it counts: a resume after a crash trusts the file's size
					if (sinceSync >= SYNC_EVERY) {
						sinceSync = 0;
						await fh.datasync();
					}
					if (sinceReport >= REPORT_EVERY) {
						sinceReport = 0;
						report(offset, size);
					}
				}
				if (offset > before) failures = 0;
				else if (++failures > MAX_RETRIES) throw new Error(`${url} stopped sending data.`);
			} catch (e) {
				// a drop after real progress starts the count again: only drops in a row give up
				if (offset > before) failures = 0;
				if (!retryable(e) || ++failures > MAX_RETRIES) throw e;
				console.warn(`Download of ${url} failed (${String(e)}); retrying.`);
				await Bun.sleep(1000 * failures);
			}
		}
		await fh.sync();
	} finally {
		await fh.close();
	}
	if ((await fileSize(path)) !== size) throw new Error(`The download of ${url} is incomplete.`);
	await unlink(marker);
	report(size, size);
}

/** Wait for `p`, or reject as soon as `signal` fires (the work behind `p` goes on). */
function until<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return p;
	signal.throwIfAborted();
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason);
		signal.addEventListener('abort', onAbort, { once: true });
		p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
	});
}

/** An opener for setSourceOpener(): model files cached in `dir`. */
export function diskOpener(dir: string, mirror: string | null) {
	const inflight = new Map<string, { done: Promise<void>; listeners: Set<Progress> }>();

	return async function openOnDisk(url: string, opts: OpenOptions): Promise<RandomAccessSource> {
		const path = localPath(dir, url, mirror);
		const size = opts.size ?? (await until(remoteSize(url), opts.signal));
		const marker = await Bun.file(path + MARKER).exists();
		if (!marker && (await fileSize(path)) === size) return new DiskSource(url, path, size);
		let job = inflight.get(path);
		if (!job) {
			const listeners = new Set<Progress>();
			const done = download(url, path, size, (l, t) => {
				for (const f of listeners) f(l, t);
			}).finally(() => inflight.delete(path));
			// every waiter may have given up: a failure must not go unhandled
			done.catch((e: unknown) => console.warn(`Download of ${url} failed:`, e));
			job = { done, listeners };
			inflight.set(path, job);
		}
		const listener = opts.onProgress;
		if (listener) job.listeners.add(listener);
		try {
			await until(job.done, opts.signal);
		} finally {
			if (listener) job.listeners.delete(listener);
		}
		return new DiskSource(url, path, size);
	};
}
