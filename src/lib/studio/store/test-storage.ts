// A browser's storage in memory, for the tests: IndexedDB, the private file system and Web Locks,
// as much of them as the store uses and as strict as they are where it matters (transactions that
// end by themselves and undo what they wrote, files that appear when they are closed and until then
// have their bytes in a file beside them, as Chromium does it, locks taken from their holder). One TestStorage is one browser; test-storage's `tab()` in the specs is a
// fresh set of the store's modules on it.

type Row = Record<string, unknown>;

const named = (name: string, message = name) => new DOMException(message, name);
/** IndexedDB answers in tasks, not in microtasks: code that awaits something else is too late. */
const later = (fn: () => void) => setTimeout(fn, 0);

// ------------------------------------------------------------------------------------ IndexedDB

class FakeRequest {
	result: unknown = undefined;
	error: DOMException | null = null;
	onsuccess: (() => void) | null = null;
	onerror: (() => void) | null = null;
	onupgradeneeded: (() => void) | null = null;
}

interface Database {
	version: number;
	stores: Map<string, { keyPath: string; rows: Map<string, Row> }>;
	/** Transactions that have not ended, in the order they were made. */
	open: FakeTransaction[];
}

class FakeTransaction {
	oncomplete: (() => void) | null = null;
	onabort: (() => void) | null = null;
	error: DOMException | null = null;
	private queue: { req: FakeRequest; run: () => unknown }[] = [];
	private written = new Map<string, Map<string, Row>>();
	private state: 'waiting' | 'running' | 'ended' = 'waiting';

	constructor(
		private storage: TestStorage,
		private db: Database,
		readonly names: string[],
		readonly mode: IDBTransactionMode
	) {
		db.open.push(this);
		later(() => this.start());
	}

	private start() {
		if (this.state !== 'waiting') return;
		// One writer at a time on a store, and no reader beside it
		const before = this.db.open.slice(0, this.db.open.indexOf(this));
		const blocked = before.some(
			(t) =>
				(t.mode === 'readwrite' || this.mode === 'readwrite') &&
				t.names.some((n) => this.names.includes(n))
		);
		if (blocked) return;
		this.state = 'running';
		this.next();
	}

	private next() {
		if (this.state !== 'running') return;
		const step = this.queue.shift();
		if (!step) return this.commit();
		const { req, run } = step;
		try {
			req.result = run();
		} catch (e) {
			req.error = e as DOMException;
			req.onerror?.();
			// Handlers and what they awaited go first, then the transaction is lost
			later(() => this.end(req.error));
			return;
		}
		req.onsuccess?.();
		later(() => this.next());
	}

	private commit() {
		const { limit, failCommit } = this.storage.database;
		if (this.mode === 'readwrite') {
			const failure = failCommit ?? (this.size() > limit ? 'QuotaExceededError' : null);
			this.storage.database.failCommit = null;
			if (failure) return this.end(named(failure));
			for (const [name, rows] of this.written) this.db.stores.get(name)!.rows = rows;
		}
		this.close();
		this.oncomplete?.();
	}

	/** Bytes of the Blobs and buffers in the stores as this transaction would leave them. */
	private size() {
		let n = 0;
		for (const [name, store] of this.db.stores)
			for (const { data } of (this.written.get(name) ?? store.rows).values())
				n += data instanceof Blob ? data.size : data instanceof ArrayBuffer ? data.byteLength : 0;
		return n;
	}

	/** Over at once; only the event comes later. */
	private end(error: DOMException | null) {
		if (this.state === 'ended') return;
		this.error = error;
		this.close();
		later(() => this.onabort?.());
	}

	private close() {
		this.state = 'ended';
		this.db.open.splice(this.db.open.indexOf(this), 1);
		for (const t of [...this.db.open]) later(() => t.start());
	}

	abort() {
		if (this.state === 'ended') throw named('InvalidStateError');
		this.end(null);
	}

	objectStore(name: string) {
		if (!this.names.includes(name)) throw named('NotFoundError');
		const store = this.db.stores.get(name)!;
		const rows = () => this.written.get(name) ?? store.rows;
		const writable = () => {
			if (!this.written.has(name)) this.written.set(name, new Map(store.rows));
			return this.written.get(name)!;
		};
		const ask = (write: boolean, run: () => unknown) => {
			if (this.state === 'ended') throw named('TransactionInactiveError');
			if (write && this.mode !== 'readwrite') throw named('ReadOnlyError');
			const req = new FakeRequest();
			this.queue.push({ req, run });
			return req;
		};
		const put = (value: Row, isNew: boolean) => {
			if (value.data instanceof Blob && this.storage.database.noBlobs)
				throw named('DataCloneError');
			const row = structuredClone(value);
			const key = row[store.keyPath];
			if (typeof key !== 'string') throw named('DataError');
			return ask(true, () => {
				if (isNew && rows().has(key)) throw named('ConstraintError');
				writable().set(key, row);
				return key;
			});
		};
		return {
			get: (key: string) => ask(false, () => structuredClone(rows().get(key))),
			getAll: () => ask(false, () => structuredClone([...rows().values()])),
			getAllKeys: () => ask(false, () => [...rows().keys()].sort()),
			put: (value: Row) => put(value, false),
			add: (value: Row) => put(value, true),
			delete: (key: string) => ask(true, () => void writable().delete(key))
		};
	}
}

// ------------------------------------------------------------------------------------ files

interface FileData {
	data: Blob;
	modified: number;
}

/** Notes every byte that is read of it. */
class WatchedFile extends File {
	constructor(
		private storage: TestStorage,
		private path: string,
		private content: FileData
	) {
		super([content.data], path.split('/').pop()!, { lastModified: content.modified });
	}

	override slice(from?: number, to?: number): Blob {
		const part = super.slice(from, to);
		const { storage, path, content } = this;
		const read = part.arrayBuffer.bind(part);
		part.arrayBuffer = async () => {
			// As a browser has it: the file on the disk is no longer the one this was made of
			if (storage.files.get(path) !== content) throw named(storage.disk.goneError);
			storage.reads.push({ path, bytes: part.size });
			return read();
		};
		return part;
	}
}

class FakeDirectory {
	readonly kind = 'directory';
	private readonly since: number;
	constructor(
		private storage: TestStorage,
		private path: string
	) {
		this.since = storage.clearings;
	}

	private check() {
		if (this.since !== this.storage.clearings) throw named('NotFoundError', 'The folder is gone.');
	}

	getDirectoryHandle(name: string) {
		return Promise.resolve(new FakeDirectory(this.storage, `${this.path}${name}/`));
	}

	async getFileHandle(name: string, { create = false } = {}): Promise<FileSystemFileHandle> {
		this.check();
		const { storage } = this;
		const path = this.path + name;
		if (!storage.files.has(path)) {
			if (!create) throw named('NotFoundError');
			storage.files.set(path, { data: new Blob([]), modified: storage.now() });
		}
		const handle = {
			kind: 'file',
			name,
			getFile: async () => {
				const file = storage.files.get(path);
				if (!file) throw named('NotFoundError');
				return new WatchedFile(storage, path, file);
			}
		};
		const writer = storage.disk.writable && { createWritable: async () => this.writable(path) };
		return { ...handle, ...writer } as unknown as FileSystemFileHandle;
	}

	private writable(path: string) {
		const { storage } = this;
		let swap = `${path}.crswap`;
		for (let n = 1; storage.files.has(swap); n++) swap = `${path}.${n}.crswap`;
		const writer = { path, swap };
		storage.writers.add(writer);
		const parts: Uint8Array<ArrayBuffer>[] = [];
		const put = (at: string) =>
			storage.files.set(at, { data: new Blob(parts), modified: storage.now() });
		put(swap);
		const end = () => {
			if (storage.writers.delete(writer)) storage.files.delete(swap);
		};
		return {
			write: async (piece: Uint8Array) => {
				if (!storage.writers.has(writer)) throw new TypeError('The stream is closed.');
				if (storage.used() + piece.length > storage.disk.limit) throw named('QuotaExceededError');
				if (storage.disk.failWrite) throw named(storage.disk.failWrite);
				parts.push(piece.slice());
				put(swap);
			},
			close: async () => {
				end();
				put(path);
			},
			abort: async () => end()
		};
	}

	async removeEntry(name: string) {
		const { storage } = this;
		const path = this.path + name;
		if ([...storage.writers].some((w) => w.path === path || w.swap === path))
			throw named('NoModificationAllowedError');
		if (!storage.files.delete(path)) throw named('NotFoundError');
	}

	async *entries() {
		this.check();
		for (const path of [...this.storage.files.keys()]) {
			const name = path.slice(this.path.length);
			if (path.startsWith(this.path) && !name.includes('/'))
				yield [name, await this.getFileHandle(name)];
		}
	}
}

// ------------------------------------------------------------------------------------ locks

interface FakeLock {
	name: string;
	mode: LockMode;
	broken(): void;
}

type LockCallback = (lock: { name: string } | null) => unknown;

class FakeLocks {
	private held: FakeLock[] = [];
	private waiting: { name: string; mode: LockMode; grant(): void }[] = [];

	private free = (name: string, mode: LockMode) =>
		!this.held.some((l) => l.name === name && (l.mode === 'exclusive' || mode === 'exclusive'));

	request(name: string, options: LockOptions, fn: LockCallback): Promise<unknown> {
		const { mode = 'exclusive', ifAvailable, steal, signal } = options;
		return new Promise((resolve, reject) => {
			const grant = () => {
				const lock: FakeLock = {
					name,
					mode,
					broken: () => reject(named('AbortError', 'The lock was stolen.'))
				};
				this.held.push(lock);
				// A while after its holder is done, and before that hears of it
				const done = () =>
					new Promise<void>((resolve) =>
						later(() => {
							this.held = this.held.filter((l) => l !== lock);
							this.settle();
							resolve();
						})
					);
				queueMicrotask(() => {
					Promise.resolve(fn({ name })).finally(done).then(resolve, reject);
				});
			};
			if (steal) {
				for (const lock of this.held.filter((l) => l.name === name)) lock.broken();
				this.held = this.held.filter((l) => l.name !== name);
				grant();
			} else if (this.free(name, mode)) grant();
			else if (ifAvailable) queueMicrotask(() => resolve(fn(null)));
			else {
				const wait = { name, mode, grant };
				this.waiting.push(wait);
				signal?.addEventListener('abort', () => {
					if (!this.waiting.includes(wait)) return;
					this.waiting = this.waiting.filter((w) => w !== wait);
					reject(signal.reason as Error);
				});
			}
		});
	}

	private settle() {
		for (const wait of [...this.waiting]) {
			if (!this.free(wait.name, wait.mode)) continue;
			this.waiting = this.waiting.filter((w) => w !== wait);
			wait.grant();
		}
	}

	query() {
		return Promise.resolve({ held: this.held.map(({ name, mode }) => ({ name, mode })) });
	}
}

// ------------------------------------------------------------------------------------ all of it

export class TestStorage {
	/** The private file system, by path; `reads` is every stretch read of its files. */
	readonly files = new Map<string, FileData>();
	reads: { path: string; bytes: number }[] = [];
	/** Files being written: neither they nor what is written of them can be removed. */
	readonly writers = new Set<{ path: string; swap: string }>();
	readonly disk = {
		/** getDirectory rejects when false, as in a private window. */
		available: true,
		/** Files have no createWritable when false, as in Safari 18. */
		writable: true,
		limit: Infinity,
		/** Name of the error every write fails with. */
		failWrite: null as string | null,
		/** What reading a file that was replaced or removed throws: 'AbortError' in Firefox. */
		goneError: 'NotReadableError'
	};
	readonly database = {
		limit: Infinity,
		/** Name of the error the next commit of a writer fails with. */
		failCommit: null as string | null,
		/** Blobs can't be stored, as in a private window of Safari. */
		noBlobs: false
	};
	/** What estimate() says; null: it rejects. */
	estimate: { usage: number; quota: number } | null = { usage: 0, quota: 1e12 };
	persisted = false;
	clearings = 0;
	/** How far this browser's clock is ahead of the real one, in ms. */
	ahead = 0;

	private databases = new Map<string, Database>();

	now = () => Date.now() + this.ahead;

	/** Bytes in the private file system. */
	used = () => [...this.files.values()].reduce((n, f) => n + f.data.size, 0);

	/** The browser is killed: what was being written stays as far as it had come. */
	crash() {
		this.writers.clear();
	}

	/** What a crash leaves of a file of the studio's that was being written. */
	async halfWritten(name: string, bytes: number) {
		const dir = await new FakeDirectory(this, '/').getDirectoryHandle('studio');
		const out = await (await dir.getFileHandle(name, { create: true })).createWritable();
		await out.write(new Uint8Array(bytes));
		this.crash();
	}

	/** The person deletes the site's files: folders that were open are gone for good. */
	clearFiles() {
		this.files.clear();
		this.writers.clear();
		this.clearings++;
	}

	/** The rows of a store as they are, to look at and to damage. */
	rows(name: string): Map<string, Row> {
		return this.databases.get('yue2-studio')!.stores.get(name)!.rows;
	}

	get databaseNames() {
		return [...this.databases.keys()];
	}

	readonly indexedDB = {
		open: (name: string, version: number) => {
			const req = new FakeRequest();
			later(() => {
				let db = this.databases.get(name);
				if (!db) this.databases.set(name, (db = { version: 0, stores: new Map(), open: [] }));
				if (version < db.version) {
					req.error = named('VersionError');
					return req.onerror?.();
				}
				req.result = this.connection(db);
				if (version > db.version) {
					db.version = version;
					req.onupgradeneeded?.();
				}
				req.onsuccess?.();
			});
			return req;
		}
	};

	/** Connections closed by the browser, as it does when the site's data is cleared. */
	dropConnections() {
		for (const c of this.connections) c.closed = true;
	}
	private connections: { closed: boolean }[] = [];

	private connection(db: Database) {
		const state = { closed: false };
		this.connections.push(state);
		return {
			objectStoreNames: { contains: (name: string) => db.stores.has(name) },
			createObjectStore: (name: string, { keyPath }: { keyPath: string }) =>
				void db.stores.set(name, { keyPath, rows: new Map() }),
			transaction: (names: string[], mode: IDBTransactionMode) => {
				if (state.closed) throw named('InvalidStateError');
				return new FakeTransaction(this, db, names, mode);
			},
			close: () => void (state.closed = true)
		};
	}

	readonly locks = new FakeLocks();

	readonly navigator = {
		locks: this.locks,
		storage: {
			getDirectory: async () => {
				if (!this.disk.available) throw named('UnknownError');
				return new FakeDirectory(this, '/');
			},
			estimate: async () => {
				if (!this.estimate) throw new TypeError('no estimate');
				return this.estimate;
			},
			persisted: async () => this.persisted,
			persist: async () => (this.persisted = true)
		}
	};

	/** What to put in place of the globals of these names. */
	get globals(): Record<string, unknown> {
		return { indexedDB: this.indexedDB, navigator: this.navigator };
	}
}
