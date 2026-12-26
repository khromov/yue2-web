// Which pages may call the API, and under which names. Browsers say where a page is from in the
// Origin header, but not when it asks its own server for something; what they always say is which
// server they mean to ask (Host).

import { hostname } from 'node:os';
import { isLocalOrigin } from './ip';

/** Who may ask, of the settings in config.ts. */
export interface Access {
	/** CORS_ORIGINS: origins, "*" for any, "local" for the pages of this machine. */
	origins: string[];
	/** LOCAL: a person's own server. */
	local: boolean;
	/** The server has pages of its own (SERVE_SITE). */
	site: boolean;
}

/** This machine's name on the local network (Bonjour, mDNS). */
function bonjourName(): string {
	// macOS has it apart from the hostname, which the router may have given
	const mac =
		process.platform === 'darwin' &&
		Bun.spawnSync(['/usr/sbin/scutil', '--get', 'LocalHostName']).stdout.toString().trim();
	return `${mac || hostname().split('.')[0]}.local`.toLowerCase();
}
const OWN_NAME = bonjourName();

function nameIn(url: string): string | null {
	try {
		return new URL(url).hostname;
	} catch {
		return null;
	}
}

/**
 * Whether the request asks for this server by a name of its own. Any site can point its own name
 * at this machine (DNS rebinding), and is then to the browser a page of this very server. A
 * person's own server must not answer it: it goes by an address, by this machine's name, or by
 * that of an origin CORS_ORIGINS lists (behind a proxy, for example).
 */
export function hostAllowed(
	req: Request,
	{ origins, local }: Omit<Access, 'site'>,
	own = OWN_NAME
): boolean {
	if (origins.includes('*') || !(local || origins.includes('local'))) return true;
	const host = req.headers.get('host');
	// no browser leaves it out
	if (host === null) return true;
	const name = nameIn(`http://${host}`);
	if (name === null) return false;
	return (
		name === 'localhost' ||
		name === own ||
		/^[\d.]+$|^\[/.test(name) ||
		origins.some((o) => nameIn(o) === name)
	);
}

/**
 * Whether the page that asks may. The page this server served itself always may: its origin is the
 * host it asks, which hostAllowed has looked at.
 */
export function originAllowed(req: Request, { origins, site }: Omit<Access, 'local'>): boolean {
	const origin = req.headers.get('origin');
	if (!origin || origins.includes('*') || origins.includes(origin)) return true;
	if (origins.includes('local') && isLocalOrigin(origin)) return true;
	if (!site) return false;
	try {
		return new URL(origin).host === req.headers.get('host');
	} catch {
		return false;
	}
}
