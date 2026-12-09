// Proof-of-work challenges (the page's side: src/lib/remote/pow.ts). A challenge is stateless
// and signed, `<expires>.<bits>.<random>.<hmac>`, so issuing one costs nothing; each is accepted
// once, until it expires.

import { timingSafeEqual } from 'node:crypto';
import { leadingZeroBits, powInput } from '../../src/lib/remote/pow';

export class Pow {
	/** Challenges already spent, until they expire. */
	private used = new Map<string, number>();

	constructor(
		private secret: string,
		readonly bits: number,
		private ttlMs: number
	) {}

	private sign(body: string): string {
		return new Bun.CryptoHasher('sha256', this.secret).update(body).digest('hex').slice(0, 32);
	}

	issue(now = Date.now()): { challenge: string; bits: number } {
		const random = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('hex');
		const body = `${now + this.ttlMs}.${this.bits}.${random}`;
		return { challenge: `${body}.${this.sign(body)}`, bits: this.bits };
	}

	/** Check a solution and spend its challenge. Returns why it is refused, or null. */
	redeem(challenge: unknown, nonce: unknown, now = Date.now()): string | null {
		if (typeof challenge !== 'string' || typeof nonce !== 'string') return 'No proof of work.';
		if (challenge.length > 200 || nonce.length > 32) return 'The proof of work is malformed.';
		const parts = challenge.split('.');
		if (parts.length !== 4) return 'The proof of work is malformed.';
		const [expires, bits, , sig] = parts as [string, string, string, string];
		const want = Buffer.from(this.sign(parts.slice(0, 3).join('.')));
		const got = Buffer.from(sig);
		if (got.length !== want.length || !timingSafeEqual(got, want))
			return 'The challenge was not issued by this server (it may have restarted).';
		if (Number(expires) < now) return 'The challenge expired.';
		if (Number(bits) < this.bits) return 'The challenge is too easy.';
		if (this.used.has(challenge)) return 'The challenge was already used.';
		const hash = new Bun.CryptoHasher('sha256').update(powInput(challenge, nonce)).digest();
		if (leadingZeroBits(hash) < Number(bits)) return 'The proof of work is wrong.';
		this.used.set(challenge, Number(expires));
		return null;
	}

	/** Forget spent challenges that have expired anyway. */
	sweep(now = Date.now()) {
		for (const [c, expires] of this.used) if (expires < now) this.used.delete(c);
	}
}
