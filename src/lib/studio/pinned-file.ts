// A small model's file: fetched once, kept in the browser, and checked every time it is read.

import { hfUrl, isOverridden, type HFFile } from '../yue2/models';
import { cacheKey, deleteCached, openSource, type OpenOptions } from '../yue2/storage';

export interface PinnedFile extends HFFile {
	/** Of the whole file, in hex; checked every time it is loaded. */
	sha256: string;
}

/** Bytes read at once: what comes from a mirror is not cached, and shows its progress by these. */
const READ_STEP = 32 << 20;

export async function readPinnedFile(
	file: PinnedFile,
	{ onProgress, ...o }: Pick<OpenOptions, 'onProgress' | 'onState' | 'onTurn' | 'signal'> = {}
): Promise<Uint8Array<ArrayBuffer>> {
	const url = hfUrl(file);
	const source = await openSource(url, { ...o, size: file.size, onProgress });
	const mirrored = isOverridden(url);
	const bytes = new Uint8Array(file.size);
	for (let at = 0; at < file.size; at += READ_STEP) {
		o.signal?.throwIfAborted();
		const part = await source.read(at, Math.min(READ_STEP, file.size - at));
		bytes.set(part, at);
		if (mirrored) onProgress?.(at + part.length, file.size);
	}
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
	if (hex !== file.sha256) {
		// the next try fetches it anew
		if (!mirrored) await deleteCached(await cacheKey(url)).catch(() => {});
		throw new Error(`${file.path} is damaged: it is not the file that was asked for.`);
	}
	return bytes;
}
