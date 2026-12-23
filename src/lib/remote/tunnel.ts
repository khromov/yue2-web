// The tunnel between the site and the cloud backend (backend/). The backend runs on a GPU host
// that takes no incoming connections: it calls the site, which hands it the visitors' API
// requests (protocol.ts) and relays its answers back to them. Site: src/lib/server/relay.ts;
// backend: tunnel-client.ts.
//
//   GET  /tunnel        The backend connects: server-sent events, one TunnelDown (JSON) each,
//                       `hello` first. One backend at a time: the newest connection wins.
//   POST /tunnel        Frames of the event streams it answers with (TunnelFrame[], in order);
//                       an empty list is a heartbeat. A backend silent for SILENCE_MS is gone.
//   POST /tunnel/:id    The whole answer to request :id: its status in X-Tunnel-Status, its
//                       Content-Type in X-Tunnel-Content-Type (this POST's own is always
//                       application/octet-stream: never one SvelteKit's CSRF check refuses),
//                       its body (a song's WAV, a JSON) as this one's body.
//
// Every call carries `Authorization: Bearer <BACKEND_TOKEN>`. The POSTs name the connection they
// belong to (X-Tunnel-Session); one for a connection that has ended is refused (409), and the
// backend connects again. Requests and streams of a connection end with it: a page following a
// job reconnects (protocol.ts: `?after=`) and finds it on the backend, which keeps its jobs.

/** Bumped when either side could no longer understand the other. */
export const TUNNEL_PROTOCOL = 1;

export const TUNNEL_HEADER = {
	/** The connection a POST belongs to (hello's `session`). */
	session: 'x-tunnel-session',
	/** The status of a whole answer. */
	status: 'x-tunnel-status',
	/** The Content-Type of a whole answer. */
	type: 'x-tunnel-content-type',
	/** On connecting: the commit the backend runs. */
	commit: 'x-tunnel-commit',
	/** On connecting: the backend's TUNNEL_PROTOCOL. */
	protocol: 'x-tunnel-protocol'
} as const;

/** The site pings the backend this often; the backend sends a heartbeat as often. */
export const PING_MS = 15_000;
/** Nothing heard from the other side for this long: the connection is dead. */
export const SILENCE_MS = 45_000;

/** Headers of a visitor's request that reach the backend (no cookies, no addresses). */
export const FORWARDED_HEADERS = ['content-type', 'last-event-id'] as const;

/** What the site sends the backend. */
export type TunnelDown =
	/** First on every connection: who answered. */
	| {
			type: 'hello';
			session: string;
			/** The commit the site was built from ('' if unknown). */
			commit: string;
			protocol: number;
	  }
	/** A visitor's request, to answer with POST /tunnel/:id or as an event stream. */
	| {
			type: 'request';
			id: string;
			method: string;
			/** Path and query, under /api/. */
			path: string;
			headers: Record<string, string>;
			/** The body as text (the API takes JSON only), at most 1 MB. */
			body: string | null;
			/**
			 * Who is asking, as the one-job-per-visitor rule counts them (an IPv4 address, an IPv6
			 * /64): null for a visitor on the site's own machine (development), who has no limit.
			 */
			client: string | null;
	  }
	/** The visitor is gone: stop answering request `id` (its event stream above all). */
	| { type: 'abort'; id: string }
	/**
	 * Last, before the site closes the connection: another backend connected with the same key
	 * (the newest wins). Two running at once would take turns otherwise: this one waits longer.
	 */
	| { type: 'bye'; reason: 'replaced' };

/** A piece of an event stream the backend answers a request with. */
export type TunnelFrame =
	/** It starts: 200, text/event-stream. */
	| { id: string; type: 'open' }
	| { id: string; type: 'data'; data: string }
	| { id: string; type: 'end' };
