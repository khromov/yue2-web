// For the specs: a site that has model files and a browser that keeps them, as far as storage.ts
// sees them. The site is slow, breaks off or refuses as it is told; the browser's files are written
// in place, as in a worker, and outlast the page.

import { vi } from 'vitest';

/** What the site does with the next request for a file; none left: it sends all that is asked for. */
export type Answer =
	/** Sends so many bytes and then loses the connection. */
	| { breaksAfter: number }
	/** Sends so many bytes and says that this was all. */
	| { endsAfter: number }
	/** Sends so many bytes and then nothing more, without a word. */
	| { stallsAfter: number }
	| { status: number }
	| 'unreachable';

const lost = () => new TypeError('Failed to fetch');

export class TestSite {
	readonly files = new Map<string, Uint8Array<ArrayBuffer>>();
	readonly answers = new Map<string, Answer[]>();
	/** Requests: the file's name and the byte it was asked from. */
	readonly asked: [string, number][] = [];
	/** Bytes sent at once, and what is waited for before each. */
	piece = 100;
	before: () => Promise<unknown> = () => Promise.resolve();
	/** false: something on the way ignores Range, and every answer is the whole file. */
	ranges = true;

	readonly fetch = async (url: string, { headers, signal }: RequestInit = {}) => {
		const name = url.slice(url.lastIndexOf('/') + 1);
		const range = /bytes=(\d+)-(\d+)/.exec((headers as Record<string, string>).Range)!;
		const [asked, to] = [Number(range[1]), Number(range[2]) + 1];
		this.asked.push([name, asked]);
		const from = this.ranges ? asked : 0;
		const answer = this.answers.get(name)?.shift();
		await this.before();
		if (signal?.aborted) throw signal.reason;
		if (answer === 'unreachable') throw lost();
		if (answer && 'status' in answer) return new Response(null, { status: answer.status });
		const bytes = this.files.get(name)!.slice(from, to);
		const until = answer && Object.values(answer)[0];
		let at = 0;
		const body = new ReadableStream<Uint8Array>({
			start: (c) => signal?.addEventListener('abort', () => c.error(signal.reason)),
			pull: async (c) => {
				if (until !== undefined && at >= until) {
					if ('breaksAfter' in (answer as object)) return c.error(lost());
					if ('endsAfter' in (answer as object)) return c.close();
					return new Promise(() => {});
				}
				await this.before();
				if (signal?.aborted) return;
				const piece = bytes.slice(at, Math.min(at + this.piece, until ?? Infinity));
				at += piece.length;
				if (piece.length) c.enqueue(piece);
				if (at >= bytes.length) c.close();
			}
		});
		const total = this.files.get(name)!.length;
		return new Response(body, {
			status: this.ranges ? 206 : 200,
			headers: this.ranges ? { 'Content-Range': `bytes ${from}-${to - 1}/${total}` } : {}
		});
	};
}

export class TestDisk {
	readonly files = new Map<string, Uint8Array<ArrayBuffer>>();
	/** Names of all that were ever made, in order. */
	readonly made: string[] = [];
	/** Files that are open for writing: a browser lets nobody else at them. */
	readonly open = new Set<string>();
	/** Bytes there is room for, and what it says there is where that isn't the same. */
	quota: number | null = null;
	says: number | null = null;
	private readonly queues = new Map<string, Promise<unknown>>();

	/** Bytes of a file by the end of its name, whatever goes before it. */
	sizeOf(name: string): number | null {
		for (const [key, bytes] of this.files) if (key.endsWith(name)) return bytes.length;
		return null;
	}

	private get used() {
		return [...this.files.values()].reduce((sum, f) => sum + f.length, 0);
	}

	private readonly directory = {
		getFileHandle: async (name: string, { create = false } = {}) => {
			if (!this.files.has(name)) {
				if (!create) throw new DOMException(name, 'NotFoundError');
				this.files.set(name, new Uint8Array(0));
				this.made.push(name);
			}
			return {
				getFile: async () => new File([this.files.get(name)!], name),
				createSyncAccessHandle: async () => this.handle(name)
			};
		},
		removeEntry: async (name: string) => {
			if (!this.files.delete(name)) throw new DOMException(name, 'NotFoundError');
		}
	};

	private handle(name: string) {
		if (this.open.has(name)) throw new DOMException(name, 'NoModificationAllowedError');
		this.open.add(name);
		const resize = (size: number) => {
			const others = this.used - this.files.get(name)!.length;
			if (this.quota !== null && others + size > this.quota)
				throw new DOMException(name, 'QuotaExceededError');
			const next = new Uint8Array(size);
			next.set(this.files.get(name)!.subarray(0, size));
			this.files.set(name, next);
			return next;
		};
		return {
			getSize: () => this.files.get(name)!.length,
			truncate: (size: number) => void resize(size),
			write: (bytes: Uint8Array, { at }: { at: number }) => {
				const size = Math.max(this.files.get(name)!.length, at + bytes.length);
				resize(size).set(bytes, at);
				return bytes.length;
			},
			flush: () => {},
			close: () => void this.open.delete(name)
		};
	}

	/** For `navigator`. */
	readonly navigator = {
		storage: {
			getDirectory: async () => ({ getDirectoryHandle: async () => this.directory }),
			estimate: async () => ({
				quota: this.says ?? this.quota ?? 1e12,
				usage: this.used
			})
		},
		locks: {
			request: (name: string, { signal }: LockOptions, run: () => Promise<unknown>) => {
				const work = (this.queues.get(name) ?? Promise.resolve()).then(() => {
					signal?.throwIfAborted();
					return run();
				});
				this.queues.set(
					name,
					work.catch(() => {})
				);
				return work;
			}
		}
	};
}

/** Puts both in the place of the real ones, until vi.unstubAllGlobals(). */
export function testFiles(files: Record<string, number>) {
	const site = new TestSite();
	const disk = new TestDisk();
	for (const [name, size] of Object.entries(files))
		site.files.set(
			name,
			Uint8Array.from({ length: size }, (_, i) => (i * 7 + size) % 251)
		);
	vi.stubGlobal('fetch', site.fetch);
	vi.stubGlobal('navigator', disk.navigator);
	return { site, disk };
}
