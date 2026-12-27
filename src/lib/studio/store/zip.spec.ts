import { deflateRawSync } from 'node:zlib';
import { makeZip } from 'client-zip';
import { describe, expect, it } from 'vitest';
import { noise } from './test-project';
import { crc32, entryBytes, openZip } from './zip';

const text = (s: string) => new TextEncoder().encode(s);
const MB = 1 << 20;

interface Item {
	name: string;
	data: Uint8Array;
	deflate?: boolean;
	/** What the central directory says instead of the truth. */
	says?: Partial<{ size: number; packed: number; crc: number; at: number; flags: number }>;
	/** Bytes its local header says are between it and the data. */
	skip?: number;
}

/** A ZIP written plainly here, so that it can lie. */
function zip(items: Item[], { comment = '', count = items.length, zip64 = false } = {}) {
	const parts: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let at = 0;
	const push = (b: Uint8Array) => {
		parts.push(b);
		at += b.length;
	};
	const bytes = (n: number, fill: (v: DataView) => void) => {
		const b = new Uint8Array(n);
		fill(new DataView(b.buffer));
		return b;
	};
	for (const { name, data, deflate, says, skip = 0 } of items) {
		const packed = deflate ? new Uint8Array(deflateRawSync(data)) : data;
		const start = says?.at ?? at;
		const size = says?.size ?? data.length;
		const crc = says?.crc ?? crc32(data);
		push(
			bytes(30, (v) => {
				v.setUint32(0, 0x04034b50, true);
				v.setUint16(26, text(name).length, true);
				v.setUint16(28, skip, true);
			})
		);
		push(text(name));
		push(packed);
		const wide = zip64 ? 28 : 0;
		central.push(
			bytes(46, (v) => {
				v.setUint32(0, 0x02014b50, true);
				v.setUint16(8, says?.flags ?? 0, true);
				v.setUint16(10, deflate ? 8 : 0, true);
				v.setUint32(16, crc, true);
				v.setUint32(20, zip64 ? 0xffffffff : (says?.packed ?? packed.length), true);
				v.setUint32(24, zip64 ? 0xffffffff : size, true);
				v.setUint16(28, text(name).length, true);
				v.setUint16(30, wide, true);
				v.setUint32(42, zip64 ? 0xffffffff : start, true);
			}),
			text(name),
			bytes(wide, (v) => {
				if (!zip64) return;
				v.setUint16(0, 1, true);
				v.setUint16(2, 24, true);
				v.setBigUint64(4, BigInt(size), true);
				v.setBigUint64(12, BigInt(packed.length), true);
				v.setBigUint64(20, BigInt(start), true);
			})
		);
	}
	const directory = at;
	central.forEach(push);
	const size = at - directory;
	if (zip64) {
		const record = at;
		push(
			bytes(56, (v) => {
				v.setUint32(0, 0x06064b50, true);
				v.setBigUint64(32, BigInt(count), true);
				v.setBigUint64(40, BigInt(size), true);
				v.setBigUint64(48, BigInt(directory), true);
			})
		);
		push(
			bytes(20, (v) => {
				v.setUint32(0, 0x07064b50, true);
				v.setBigUint64(8, BigInt(record), true);
			})
		);
	}
	push(
		bytes(22, (v) => {
			v.setUint32(0, 0x06054b50, true);
			v.setUint16(10, zip64 ? 0xffff : count, true);
			v.setUint32(12, zip64 ? 0xffffffff : size, true);
			v.setUint32(16, zip64 ? 0xffffffff : directory, true);
			v.setUint16(20, text(comment).length, true);
		})
	);
	push(text(comment));
	return new Blob(parts as Uint8Array<ArrayBuffer>[]);
}

const read = async (file: Blob, name: string) =>
	new TextDecoder().decode(await entryBytes((await openZip(file)).get(name)!, 10 * MB));

describe('openZip', () => {
	it('reads what client-zip writes, sizes after the data and all', async () => {
		const sound = new Uint8Array(noise(3 * (MB >> 2)).buffer);
		const file = await new Response(
			makeZip([
				{ name: 'project.json', input: '{"å":1}' },
				{ name: 'sounds/a.wav', input: new Blob([sound]).stream() },
				{ name: 'packed.txt', input: 'la '.repeat(1000), compress: true },
				{ name: 'empty', input: '' }
			])
		).blob();
		const entries = await openZip(file);
		expect([...entries.values()].map((e) => [e.name, e.size])).toEqual([
			['project.json', 8],
			['sounds/a.wav', sound.length],
			['packed.txt', 3000],
			['empty', 0]
		]);
		expect(await read(file, 'project.json')).toBe('{"å":1}');
		expect(await entryBytes(entries.get('sounds/a.wav')!, 10 * MB)).toEqual(sound);
		expect(await read(file, 'packed.txt')).toBe('la '.repeat(1000));
		expect(await read(file, 'empty')).toBe('');
	});

	it('reads stored, deflated and ZIP64 files, and past a comment that looks like an end', async () => {
		const items = [
			{ name: 'a', data: text('one') },
			{ name: 'b', data: text('two '.repeat(500)), deflate: true }
		];
		for (const file of [
			zip(items),
			zip(items, { zip64: true }),
			zip(items, { comment: `PK\x05\x06${'x'.repeat(40)}` })
		]) {
			expect(await read(file, 'a')).toBe('one');
			expect(await read(file, 'b')).toBe('two '.repeat(500));
		}
	});

	it('tells what is no ZIP file from one that lost its end', async () => {
		const whole = zip([{ name: 'a', data: text('one') }]);
		for (const file of [new Blob([]), new Blob(['x'.repeat(100)])])
			await expect(openZip(file)).rejects.toMatchObject({ reason: 'not-a-project' });
		await expect(openZip(whole.slice(0, -1))).rejects.toMatchObject({ reason: 'damaged' });
	});

	it('refuses names that point elsewhere, or twice at one thing', async () => {
		const names = ['../a', 'a/../../b', '/etc/x', '\\x', 'a\\..\\b', 'c:\\x', 'a\0b', ''];
		for (const name of names) {
			const file = zip([{ name, data: text('x') }]);
			await expect(openZip(file), JSON.stringify(name)).rejects.toMatchObject({
				reason: 'damaged'
			});
		}
		const twice = zip([
			{ name: 'a', data: text('x') },
			{ name: 'a', data: text('y') }
		]);
		await expect(openZip(twice)).rejects.toThrow('one name');
		expect((await openZip(zip([{ name: 'a..b/c', data: text('x') }]))).size).toBe(1);
	});

	it('refuses directories that lie about where things are', async () => {
		const a = { name: 'a', data: text('x'.repeat(100)) };
		const cases: [string, Blob][] = [
			['overlap', zip([a, { name: 'b', data: a.data, says: { at: 0 } }])],
			[
				'overlap',
				zip([
					{ ...a, says: { size: 110, packed: 110 } },
					{ name: 'b', data: a.data }
				])
			],
			['outside', zip([{ ...a, says: { size: 5000, packed: 5000 } }])],
			['outside', zip([{ ...a, says: { at: 0xfffffff0 } }])],
			['contradict', zip([{ ...a, says: { size: 5 } }])],
			['cut short', zip([a], { count: 2 })],
			['end is missing', zip([a]).slice(0, -8)],
			['encrypted', zip([{ ...a, says: { flags: 1 } }])]
		];
		for (const [message, file] of cases)
			await expect(openZip(file), message).rejects.toThrow(message);
	});

	it('refuses a file whose data is another’s', async () => {
		const data = text('x'.repeat(100));
		// 100 bytes of its own data, then the next one's header and name
		const file = zip([
			{ name: 'a', data, skip: 131 },
			{ name: 'b', data }
		]);
		await expect(read(file, 'a')).rejects.toThrow('overlap');
		expect(await read(file, 'b')).toBe('x'.repeat(100));
	});

	it('refuses more files than it would list', async () => {
		await expect(openZip(zip([], { count: 30_000 }))).rejects.toMatchObject({ reason: 'too-big' });
	});

	it('gives no more than an entry said it has, however much is packed in it', async () => {
		const bomb = zip([
			{ name: 'a', data: new Uint8Array(50 * MB), deflate: true, says: { size: 1000 } }
		]);
		const entry = (await openZip(bomb)).get('a')!;
		let got = 0;
		const all = async () => {
			for await (const piece of entry.pieces()) got += piece.length;
		};
		await expect(all()).rejects.toThrow('larger than it says');
		expect(got).toBe(0);
		await expect(entryBytes({ ...entry, size: 5 * MB }, MB)).rejects.toMatchObject({
			reason: 'too-big'
		});
	});

	it('notices bytes that changed or are missing', async () => {
		const data = text('x'.repeat(100));
		for (const item of [
			{ name: 'a', data, says: { crc: 1 } },
			{ name: 'a', data, deflate: true, says: { size: 101 } },
			{ name: 'a', data, deflate: true, says: { packed: 2 } }
		])
			await expect(read(zip([item]), 'a')).rejects.toMatchObject({ reason: 'damaged' });
	});
});

describe('crc32', () => {
	it('is the usual one, in one go or in pieces', () => {
		const bytes = text('123456789');
		expect(crc32(bytes)).toBe(0xcbf43926);
		expect(crc32(bytes.subarray(4), crc32(bytes.subarray(0, 4)))).toBe(0xcbf43926);
	});
});
