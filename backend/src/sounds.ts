// Sounds that come in as the body of a request: raw 32-bit floats, written to a file as they arrive,
// so that a long one is never in this server's memory as a whole.

import { open } from 'node:fs/promises';

/** The body is longer than this server takes (413), or no sound. */
export class BadSound extends Error {
	constructor(
		message: string,
		readonly status: 400 | 413 = 400
	) {
		super(message);
	}
}

const tooLong = () => new BadSound('The sound is longer than this server takes.', 413);

/**
 * Write a request's body to `path` and give its length in bytes. `most`: bytes it may have.
 * `each`: bytes that belong together (a sample of every channel).
 */
export async function receiveSound(
	req: Request,
	path: string,
	{ most, each }: { most: number; each: number }
): Promise<number> {
	const said = Number(req.headers.get('content-length') ?? 0);
	if (said > most) throw tooLong();
	if (!req.body) throw new BadSound('There is no sound in the request.');
	const file = await open(path, 'wx', 0o600);
	let bytes = 0;
	try {
		for await (const part of req.body as unknown as AsyncIterable<Uint8Array>) {
			bytes += part.byteLength;
			if (bytes > most) throw tooLong();
			await file.writeFile(part);
		}
	} finally {
		await file.close();
	}
	if (!bytes || bytes % each) throw new BadSound('The body is not a sound in 32-bit floats.');
	return bytes;
}
