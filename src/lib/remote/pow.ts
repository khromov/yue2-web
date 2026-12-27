// Proof of work for queueing a song on the remote server (hashcash): the server hands out a
// signed challenge, the page finds a nonce such that SHA-256(`${challenge}:${nonce}`) begins with
// `bits` zero bits and sends both with the job. At the default 18 bits that is about 260,000
// hashes: around a second for a page (longer on a slow phone). It doesn't prove a browser (a
// script can solve it too, faster), it makes every job cost CPU time: with the one-job-per-client
// rule and the bounded queue, a flood of requests is slow and gains nothing. Shared by the page
// (solvePow) and the server (backend/src/pow.blood checks it).

import { sha256 } from './sha256';

/** The text whose hash must begin with the zero bits. */
export function powInput(challenge: string, nonce: string): string {
	return `${challenge}:${nonce}`;
}

/** How many zero bits a hash begins with. */
export function leadingZeroBits(hash: Uint8Array): number {
	let n = 0;
	for (const byte of hash) {
		if (byte === 0) {
			n += 8;
			continue;
		}
		return n + Math.clz32(byte) - 24;
	}
	return n;
}

/** Hashes in flight at once: crypto.subtle is asynchronous, one at a time would mostly wait. */
const BATCH = 512;
/** Hashes made here in one go: a few milliseconds, then the page has its turn. */
const OWN_BATCH = 4096;

/**
 * Find a nonce for `challenge` (in batches, so the page stays responsive). Expected work: 2^bits
 * hashes.
 */
export async function solvePow(
	challenge: string,
	bits: number,
	signal?: AbortSignal
): Promise<string> {
	const enc = new TextEncoder();
	// absent from a page that came over plain http from another machine (no secure context): a
	// person's own server on the local network
	const subtle = globalThis.crypto?.subtle as SubtleCrypto | undefined;
	const batch = subtle ? BATCH : OWN_BATCH;
	for (let base = 0; ; base += batch) {
		signal?.throwIfAborted();
		const inputs = Array.from({ length: batch }, (_, i) =>
			enc.encode(powInput(challenge, String(base + i)))
		);
		let hit: number;
		if (subtle) {
			const hashes = await Promise.all(inputs.map((x) => subtle.digest('SHA-256', x)));
			hit = hashes.findIndex((h) => leadingZeroBits(new Uint8Array(h)) >= bits);
		} else {
			hit = inputs.findIndex((x) => leadingZeroBits(sha256(x)) >= bits);
			await new Promise((resolve) => setTimeout(resolve));
		}
		if (hit >= 0) return String(base + hit);
	}
}
