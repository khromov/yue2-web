// The files in a ZIP the studio has just made, without a copy of them: each is a part of it, as
// sound is stored in one as it is. For listening to a stem before the ZIP is saved.

import { openZip } from '../../store/zip';

const LOCAL = 0x04034b50;
const HEADER = 30;
/** What may stand after a file's bytes: its checksum and sizes once more. */
const BETWEEN = 64;

/** By name, in the order they are in. Only for ZIPs of our own: files must be stored, not packed. */
export async function filesIn(zip: Blob, type: string): Promise<Map<string, Blob>> {
	const files = new Map<string, Blob>();
	let at = 0;
	for (const { name, size } of (await openZip(zip)).values()) {
		at = await nextHeader(zip, at);
		const head = new DataView(await zip.slice(at, at + HEADER).arrayBuffer());
		if (head.getUint16(8, true) !== 0) throw new Error(`"${name}" is packed.`);
		const from = at + HEADER + head.getUint16(26, true) + head.getUint16(28, true);
		files.set(name, zip.slice(from, from + size, type));
		at = from + size;
	}
	return files;
}

async function nextHeader(zip: Blob, from: number): Promise<number> {
	const v = new DataView(await zip.slice(from, from + BETWEEN).arrayBuffer());
	for (let i = 0; i + 4 <= v.byteLength; i++) if (v.getUint32(i, true) === LOCAL) return from + i;
	throw new Error('A file of the ZIP is not where it should be.');
}
