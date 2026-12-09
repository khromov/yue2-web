// Proof of work for queueing a song on the remote server (hashcash): the server hands out a
// signed challenge, the page finds a nonce such that SHA-256(`${challenge}:${nonce}`) begins with
// `bits` zero bits and sends both with the job. At the default 18 bits that is about 260,000
// hashes: around a second for a page (longer on a slow phone). It doesn't prove a browser (a
// script can solve it too, faster), it makes every job cost CPU time: with the one-job-per-client
// rule and the bounded queue, a flood of requests is slow and gains nothing. Shared by the page
// (solvePow) and the server (backend/src/pow.ts checks it).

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

/**
 * Find a nonce for `challenge` (crypto.subtle, in batches, so the page stays responsive).
 * Expected work: 2^bits hashes.
 */
export async function solvePow(
	challenge: string,
	bits: number,
	signal?: AbortSignal
): Promise<string> {
	const enc = new TextEncoder();
	for (let base = 0; ; base += BATCH) {
		signal?.throwIfAborted();
		const hashes = await Promise.all(
			Array.from({ length: BATCH }, (_, i) =>
				crypto.subtle.digest('SHA-256', enc.encode(powInput(challenge, String(base + i))))
			)
		);
		const hit = hashes.findIndex((h) => leadingZeroBits(new Uint8Array(h)) >= bits);
		if (hit >= 0) return String(base + hit);
	}
}
