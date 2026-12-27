import { afterEach, describe, expect, it, vi } from 'vitest';
import { result, transact } from './db';
import { TestStorage } from './test-storage';
import { tab } from './test-tab';

// The stand-in has to fail where a browser does, or the store's tests prove nothing

afterEach(() => vi.unstubAllGlobals());

type Database = {
	transaction(names: string[], mode: IDBTransactionMode): IDBTransaction;
};

async function database(storage: TestStorage): Promise<Database> {
	const { db } = await tab(storage);
	await db.transact(['projects'], 'readonly', async () => {});
	return new Promise((resolve) => {
		const req = storage.indexedDB.open('yue2-studio', 1);
		req.onsuccess = () => resolve(req.result as Database);
	});
}

const wait = (ms = 5) => new Promise((done) => setTimeout(done, ms));

describe('the IndexedDB stand-in', () => {
	it('undoes what an aborted transaction wrote', async () => {
		const storage = new TestStorage();
		const db = await database(storage);
		const t = db.transaction(['projects'], 'readwrite');
		t.objectStore('projects').put({ id: 'a' });
		await wait();
		const again = db.transaction(['projects'], 'readwrite');
		const aborted = new Promise<void>((done) => (again.onabort = () => done()));
		again.objectStore('projects').put({ id: 'b' });
		again.objectStore('projects').delete('a').onsuccess = () => again.abort();
		await aborted;
		expect([...storage.rows('projects').keys()]).toEqual(['a']);
	});

	it('ends a transaction that is waited in, and refuses what comes after', async () => {
		const db = await database(new TestStorage());
		const t = db.transaction(['projects'], 'readwrite');
		const store = t.objectStore('projects');
		store.put({ id: 'a' });
		await wait(20);
		expect(() => store.put({ id: 'b' })).toThrow('TransactionInactiveError');
	});

	it('keeps copies, not the objects it was given', async () => {
		const storage = new TestStorage();
		const db = await database(storage);
		const value = { id: 'a', list: [1] };
		db.transaction(['projects'], 'readwrite').objectStore('projects').put(value);
		value.list.push(2);
		await wait();
		expect(storage.rows('projects').get('a')).toEqual({ id: 'a', list: [1] });
	});

	it('lets writers of one store in one after the other', async () => {
		const storage = new TestStorage();
		const { db } = await tab(storage);
		const add = () =>
			db.transact(['projects'], 'readwrite', async (store) => {
				const row = await db.result<{ n: number } | undefined>(store('projects').get('a'));
				await db.result(store('projects').put({ id: 'a', n: (row?.n ?? 0) + 1 }));
			});
		await Promise.all([add(), add(), add()]);
		expect(storage.rows('projects').get('a')).toEqual({ id: 'a', n: 3 });
	});
});

describe('the file system stand-in', () => {
	it('shows a file’s bytes once it is closed, and not those of an abandoned one', async () => {
		const storage = new TestStorage();
		const dir = await storage.navigator.storage.getDirectory();
		const handle = await dir.getFileHandle('a', { create: true });
		const size = async () => (await handle.getFile()).size;
		const first = await handle.createWritable();
		await first.write(new Uint8Array(3));
		expect(await size()).toBe(0);
		await first.close();
		expect(await size()).toBe(3);
		const second = await handle.createWritable();
		await second.write(new Uint8Array(9));
		await second.abort();
		expect(await size()).toBe(3);
	});

	it('has what is being written in a file beside it, locks both, and keeps it in a crash', async () => {
		const storage = new TestStorage();
		const dir = await storage.navigator.storage.getDirectory();
		const names = () => [...storage.files.keys()];
		const handle = await dir.getFileHandle('a', { create: true });
		const [first, second] = [await handle.createWritable(), await handle.createWritable()];
		await first.write(new Uint8Array(3));
		expect(names()).toEqual(['/a', '/a.crswap', '/a.1.crswap']);
		for (const name of ['a', 'a.crswap'])
			await expect(dir.removeEntry(name)).rejects.toThrow('NoModificationAllowedError');
		await second.close();
		storage.crash();
		await expect(first.write(new Uint8Array(3))).rejects.toThrow('closed');
		expect(names()).toEqual(['/a', '/a.crswap']);
		expect(storage.used()).toBe(3);
		await dir.removeEntry('a.crswap');
		expect(names()).toEqual(['/a']);
	});

	it('does not read a file that was replaced since it was opened', async () => {
		const storage = new TestStorage();
		const dir = await storage.navigator.storage.getDirectory();
		const handle = await dir.getFileHandle('a', { create: true });
		const file = await handle.getFile();
		const out = await handle.createWritable();
		await out.close();
		await expect(file.slice(0, 1).arrayBuffer()).rejects.toThrow('NotReadableError');
	});
});

describe('the locks stand-in', () => {
	it('gives an exclusive lock to one, queues the next, and lets a third steal it', async () => {
		const { locks } = new TestStorage();
		let letGo!: () => void;
		const first = locks.request('a', {}, () => new Promise<void>((done) => (letGo = done)));
		await wait();
		expect(await locks.request('a', { ifAvailable: true }, (l) => l)).toBeNull();
		const second = locks.request('a', {}, () => 'second');
		letGo();
		await Promise.resolve();
		expect((await locks.query()).held).toHaveLength(1);
		await first;
		expect(await second).toBe('second');

		const robbed = locks.request('a', {}, () => new Promise(() => {}));
		await wait();
		const thief = locks.request('a', { steal: true }, () => 'mine');
		await expect(robbed).rejects.toThrow('stolen');
		expect(await thief).toBe('mine');
		expect((await locks.query()).held).toEqual([]);
	});
});

describe('transact', () => {
	it('stores nothing when its body throws, and says what it threw', async () => {
		const storage = new TestStorage();
		await tab(storage);
		await expect(
			transact(['projects'], 'readwrite', async (store) => {
				await result(store('projects').put({ id: 'a' }));
				throw new Error('changed my mind');
			})
		).rejects.toThrow('changed my mind');
		expect(storage.rows('projects').size).toBe(0);
	});

	it('opens another connection when the browser closed the one it had', async () => {
		const storage = new TestStorage();
		const { db } = await tab(storage);
		await db.transact(['projects'], 'readonly', async () => {});
		storage.dropConnections();
		const all = db.transact(['projects'], 'readonly', (store) =>
			db.result(store('projects').getAll())
		);
		expect(await all).toEqual([]);
	});
});
