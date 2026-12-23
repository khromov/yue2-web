// The site's one relay to the cloud backend (relay.ts), shared by the routes that use it.

import { dev } from '$app/env';
import { ADDRESS_HEADER, BACKEND_TOKEN } from '$app/env/private';
import { clientKey } from './ip';
import { Relay } from './relay';

// Kept on globalThis: in `vite dev` a module reloaded by HMR would otherwise start a second relay,
// without the backend connected to the first
const KEY = Symbol.for('yue2.relay');
const store = globalThis as typeof globalThis & { [KEY]?: Relay };

export function relay(): Relay {
	return (store[KEY] ??= new Relay({
		// `vite dev` listens on this machine only: a fixed key there spares a setting
		token: BACKEND_TOKEN ?? (dev ? 'local' : null),
		commit: __BUILD_COMMIT__
	}));
}

/** Who is asking, as the one-job rule counts them: null for a visitor on this machine. */
export function visitor(request: Request, getClientAddress: () => string): string | null {
	let ip: string;
	try {
		ip = getClientAddress() ?? 'unknown';
	} catch {
		// ADDRESS_HEADER is set and the request lacks it: not through the proxy
		ip = 'unknown';
	}
	return clientKey(request, ip, !!ADDRESS_HEADER);
}
