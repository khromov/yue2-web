// A run stopped on request: by the engine worker (client.ts) or on the remote server
// (src/lib/remote/client.ts). A module of its own, so the remote client (and the server that
// type-checks it, backend/) need not import the engine worker's client and what it reaches.

export class CancelledError extends Error {
	constructor() {
		super('Cancelled.');
	}
}
