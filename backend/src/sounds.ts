// Sounds that come in as the body of a request: raw 32-bit floats, written to a file as they arrive,
// so that a long one is never in this server's memory as a whole.

import { open } from 'node:fs/promises';

/** The body is longer than this server takes (413), stopped arriving (408), or is no sound. */
export class BadSound extends Error {
	constructor(
		message: string,
		readonly status: 400 | 408 | 413 = 400
	) {
		super(message);
	}
}

const tooLong = () => new BadSound('The sound is longer than this server takes.', 413);

/** With nothing of it for this long, it won't come any more. */
const IDLE_MS = 30_000;
/** However slowly it comes: its place in the queue is another's then. */
const WHOLE_MS = 15 * 60_000;

/**
 * Write a request's body to `path` and give its length in bytes. `most`: bytes it may have.
 * `each`: bytes that belong together (a sample of every channel).
 */
export async function receiveSound(
	req: Request,
	path: string,
	{ most, each }: { most: number; each: number },
	{ idleMs = IDLE_MS, wholeMs = WHOLE_MS } = {}
): Promise<number> {
	const said = Number(req.headers.get('content-length') ?? 0);
	if (said > most) throw tooLong();
	if (!req.body) throw new BadSound('There is no sound in the request.');
	const reader = req.body.getReader();
	const end = Date.now() + wholeMs;
	const next = () => {
		let timer: Timer;
		const late = new Promise<never>((_, reject) => {
			const why = () => reject(new BadSound('The sound stopped arriving.', 408));
			timer = setTimeout(why, Math.max(0, Math.min(idleMs, end - Date.now())));
		});
		return Promise.race([reader.read(), late]).finally(() => clearTimeout(timer));
	};
	const file = await open(path, 'wx', 0o600);
	let bytes = 0;
	try {
		for (let part = await next(); !part.done; part = await next()) {
			bytes += part.value.byteLength;
			if (bytes > most) throw tooLong();
			await file.writeFile(part.value);
		}
	} finally {
		await file.close();
		void reader.cancel().catch(() => {});
	}
	if (!bytes || bytes % each) throw new BadSound('The body is not a sound in 32-bit floats.');
	return bytes;
}

/** Holds back who asks for too much at once. A client of null has no limit of its own (this machine). */
export class Gate {
	private inside: (string | null)[] = [];

	/** `each`: requests of one client, `all`: of everybody. */
	constructor(
		private each: number,
		private all: number
	) {}

	/** Lets one in: how it leaves again, which may be said twice. Or why not. */
	enter(client: string | null): (() => void) | 'ip-busy' | 'queue-full' {
		if (client !== null && this.inside.filter((c) => c === client).length >= this.each)
			return 'ip-busy';
		if (this.inside.length >= this.all) return 'queue-full';
		this.inside.push(client);
		let left = false;
		return () => {
			if (!left) this.inside.splice(this.inside.indexOf(client), 1);
			left = true;
		};
	}

	has(client: string): boolean {
		return this.inside.includes(client);
	}

	get size(): number {
		return this.inside.length;
	}
}
