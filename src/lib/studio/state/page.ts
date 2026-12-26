// What the studio reads of the page it runs in: its address, the server it came from, and the
// little it keeps in localStorage.

import { remoteServer } from '../../remote/client';

/** What it is told of the page, by start(). */
export interface PageFacts {
	/** ?mock: stand-ins for everything that needs a GPU or a download. */
	mock: boolean;
	/** The server this page may use, and whether the page came from it. */
	server: string | null;
	own: boolean;
	/** ?paced=1 or 0: the engine's paced mode; null: its own choice. */
	paced: boolean | null;
}

/**
 * What of the page's address and its own HTML the setup needs; in the browser only. `built`: the
 * server the site was built with, which is offered and no more. The one that served the page, or
 * that a ?remote= link names, is the person's own.
 */
export function pageFacts(built: string | undefined): PageFacts {
	const query = new URLSearchParams(location.search);
	const paced = query.get('paced');
	return {
		mock: query.has('mock'),
		server: remoteServer(location.search, built),
		own: remoteServer(location.search, undefined) !== null,
		paced: paced === '1' ? true : paced === '0' ? false : null
	};
}

export function stored(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null; // storage blocked
	}
}

export function store(key: string, value: string | null) {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		/* storage blocked: it lasts until the page is closed */
	}
}
