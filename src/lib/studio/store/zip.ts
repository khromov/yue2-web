// Reading ZIP files that anybody may have made (APPNOTE.TXT, PKWARE): stored and deflated entries,
// ZIP64. The central directory is what counts. Everything it says is checked against the file
// before it is believed, and an entry never gives more bytes than it said it has.

import { ProjectFileError } from './errors';

const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

const END_BYTES = 22;
const MAX_COMMENT = 0xffff;
const MAX_ENTRIES = 20_000;
const MAX_DIRECTORY = 16 << 20;
const MAX_NAME = 512;
/** Read at a time. */
const PIECE = 1 << 20;

const damaged = (what: string) =>
	new ProjectFileError('damaged', `The ZIP file is damaged: ${what}.`);

const notOne = () => new ProjectFileError('not-a-project', 'This is no ZIP file.');

export interface ZipEntry {
	name: string;
	/** Bytes once unpacked: exactly as many come. */
	size: number;
	/**
	 * The unpacked bytes, checked against their checksum at the end: what came before an error is
	 * not to be kept. Can be called again.
	 */
	pieces(): AsyncGenerator<Uint8Array<ArrayBuffer>>;
}

interface Record {
	name: string;
	method: number;
	crc: number;
	packed: number;
	size: number;
	/** Where its local header begins, and before where its data has to end. */
	at: number;
	end: number;
}

async function view(file: Blob, from: number, to: number): Promise<DataView<ArrayBuffer>> {
	if (from < 0 || to > file.size || from > to) throw damaged('it points outside itself');
	const buf = await file.slice(from, to).arrayBuffer();
	if (buf.byteLength !== to - from) throw damaged('it could not be read');
	return new DataView(buf);
}

/** A 64-bit number that a file's offset can be. */
function long(v: DataView, at: number): number {
	const n = v.getBigUint64(at, true);
	if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw damaged('a size is impossible');
	return Number(n);
}

interface Directory {
	at: number;
	size: number;
	count: number;
}

async function findDirectory(file: Blob): Promise<Directory> {
	if (file.size < END_BYTES) throw notOne();
	const from = Math.max(0, file.size - END_BYTES - MAX_COMMENT);
	const tail = await view(file, from, file.size);
	let end = tail.byteLength - END_BYTES;
	// Its comment has to end where the file does: the signature alone may be part of a comment
	while (end >= 0) {
		if (tail.getUint32(end, true) === END) {
			if (end + END_BYTES + tail.getUint16(end + 20, true) === tail.byteLength) break;
		}
		end--;
	}
	if (end < 0) {
		// one that is cut short still begins as one
		const head = await view(file, 0, 4);
		throw head.getUint32(0, true) === LOCAL ? damaged('its end is missing') : notOne();
	}
	if (tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true))
		throw damaged('it is one part of several');
	const found: Directory = {
		count: tail.getUint16(end + 10, true),
		size: tail.getUint32(end + 12, true),
		at: tail.getUint32(end + 16, true)
	};
	const endAt = from + end;
	if (found.count !== 0xffff && found.size !== 0xffffffff && found.at !== 0xffffffff) return found;
	// Too large for these fields: the ZIP64 record has them, and the locator before us has that
	if (endAt < 20) return found;
	const locator = await view(file, endAt - 20, endAt);
	if (locator.getUint32(0, true) !== LOCATOR64) return found;
	const at64 = long(locator, 8);
	const end64 = await view(file, at64, at64 + 56);
	if (end64.getUint32(0, true) !== END64) throw damaged('its ZIP64 record is missing');
	return { count: long(end64, 32), size: long(end64, 40), at: long(end64, 48) };
}

/** The sizes and the offset out of an entry's ZIP64 field, for those that didn't fit theirs. */
function widen(v: DataView, from: number, to: number, r: Record) {
	for (let at = from; at + 4 <= to;) {
		const id = v.getUint16(at, true);
		const next = at + 4 + v.getUint16(at + 2, true);
		if (next > to) throw damaged('a field is cut short');
		if (id === 1) {
			let p = at + 4;
			for (const key of ['size', 'packed', 'at'] as const) {
				if (r[key] !== 0xffffffff) continue;
				if (p + 8 > next) throw damaged('a ZIP64 field is cut short');
				r[key] = long(v, p);
				p += 8;
			}
			return;
		}
		at = next;
	}
}

function readDirectory(v: DataView<ArrayBuffer>, { at: start, count }: Directory): Record[] {
	const text = new TextDecoder('utf-8', { fatal: true });
	const records: Record[] = [];
	const names = new Set<string>();
	let at = 0;
	for (let i = 0; i < count; i++) {
		if (at + 46 > v.byteLength || v.getUint32(at, true) !== CENTRAL)
			throw damaged('its table of contents is cut short');
		const flags = v.getUint16(at + 8, true);
		const nameEnd = at + 46 + v.getUint16(at + 28, true);
		const extraEnd = nameEnd + v.getUint16(at + 30, true);
		const next = extraEnd + v.getUint16(at + 32, true);
		if (next > v.byteLength) throw damaged('its table of contents is cut short');
		if (nameEnd - at - 46 > MAX_NAME) throw damaged('a name is too long');
		let name: string;
		try {
			name = text.decode(new Uint8Array(v.buffer, v.byteOffset + at + 46, nameEnd - at - 46));
		} catch {
			throw damaged('a name is no text');
		}
		// Nothing is ever stored under these names, but nobody honest writes one of these either
		if (!name || /^[/\\]|(^|[/\\])\.\.([/\\]|$)|^[a-z]:|\0/i.test(name))
			throw damaged('a name points outside of it');
		if (names.has(name)) throw damaged('two files have one name');
		names.add(name);
		const record: Record = {
			name,
			method: v.getUint16(at + 10, true),
			crc: v.getUint32(at + 16, true),
			packed: v.getUint32(at + 20, true),
			size: v.getUint32(at + 24, true),
			at: v.getUint32(at + 42, true),
			end: start
		};
		widen(v, nameEnd, extraEnd, record);
		if (flags & 1) throw damaged('it is encrypted');
		if (record.method !== 0 && record.method !== 8)
			throw damaged('it is compressed in an unknown way');
		if (record.method === 0 && record.packed !== record.size)
			throw damaged('the sizes of a file contradict each other');
		if (record.at + 30 + record.packed > start) throw damaged('it points outside itself');
		records.push(record);
		at = next;
	}
	// No two may share bytes: a small file could unpack to any size that way
	const inOrder = [...records].sort((a, b) => a.at - b.at);
	inOrder.forEach((r, i) => {
		if (i + 1 < inOrder.length) r.end = inOrder[i + 1].at;
		if (r.at + 30 + r.packed > r.end) throw damaged('two files overlap');
	});
	return records;
}

/** What is in a ZIP file, by name. Throws ProjectFileError when it isn't sound. */
export async function openZip(file: Blob): Promise<Map<string, ZipEntry>> {
	const directory = await findDirectory(file);
	if (directory.count > MAX_ENTRIES || directory.size > MAX_DIRECTORY)
		throw new ProjectFileError('too-big', 'There are too many files in this ZIP file.');
	const v = await view(file, directory.at, directory.at + directory.size);
	return new Map(
		readDirectory(v, directory).map((r) => [
			r.name,
			{ name: r.name, size: r.size, pieces: () => unpack(file, r) }
		])
	);
}

async function* unpack(file: Blob, r: Record): AsyncGenerator<Uint8Array<ArrayBuffer>> {
	const local = await view(file, r.at, r.at + 30);
	if (local.getUint32(0, true) !== LOCAL) throw damaged(`"${r.name}" isn't where it should be`);
	const from = r.at + 30 + local.getUint16(26, true) + local.getUint16(28, true);
	if (from + r.packed > r.end) throw damaged('two files overlap');
	const packed = file.slice(from, from + r.packed);
	let size = 0;
	let crc = 0;
	for await (const piece of r.method === 0 ? stored(packed) : inflated(packed, r.name)) {
		size += piece.length;
		if (size > r.size) throw damaged(`"${r.name}" is larger than it says`);
		crc = crc32(piece, crc);
		yield piece;
	}
	if (size !== r.size || crc !== r.crc) throw damaged(`"${r.name}" isn't what was put in`);
}

async function* stored(blob: Blob): AsyncGenerator<Uint8Array<ArrayBuffer>> {
	for (let at = 0; at < blob.size; at += PIECE)
		yield new Uint8Array(await blob.slice(at, at + PIECE).arrayBuffer());
}

async function* inflated(blob: Blob, name: string): AsyncGenerator<Uint8Array<ArrayBuffer>> {
	const reader = blob.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read().catch((e: unknown) => {
				throw new ProjectFileError('damaged', `"${name}" can't be unpacked.`, { cause: e });
			});
			if (done) return;
			yield value;
		}
	} finally {
		// Whoever reads may stop early: a file larger than it says is not unpacked to its end
		await reader.cancel().catch(() => {});
	}
}

/** A whole entry in memory, `max` bytes at the most. */
export async function entryBytes(entry: ZipEntry, max: number): Promise<Uint8Array<ArrayBuffer>> {
	if (entry.size > max)
		throw new ProjectFileError('too-big', `"${entry.name}" is too large to be read.`);
	const out = new Uint8Array(entry.size);
	let at = 0;
	for await (const piece of entry.pieces()) {
		out.set(piece, at);
		at += piece.length;
	}
	return out;
}

let table: Uint32Array | null = null;

/** CRC-32 as ZIP has it (reflected 0xEDB88320), going on from the bytes before. */
export function crc32(bytes: Uint8Array, before = 0): number {
	table ??= Uint32Array.from({ length: 256 }, (_, n) => {
		for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
		return n;
	});
	let crc = ~before;
	for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 0xff];
	return ~crc >>> 0;
}
