// Who is asking, for the cloud's one-job-per-visitor rule (the backend counts by what the relay
// tells it: src/lib/remote/tunnel.ts). The visitor's address is getClientAddress()'s: the TCP
// peer, or behind a proxy the header adapter-bun is told to read (ADDRESS_HEADER, XFF_DEPTH).

/** Expand an IPv6 address to its 8 groups of 4 hex digits, or null when it isn't one. */
function expandV6(ip: string): string[] | null {
	const halves = ip.split('::');
	if (halves.length > 2) return null;
	const parse = (s: string) => (s ? s.split(':') : []);
	let head = parse(halves[0] ?? '');
	let tail = halves.length === 2 ? parse(halves[1] ?? '') : [];
	// an embedded IPv4 tail (::ffff:1.2.3.4) is two groups
	const last = tail.length ? tail : head;
	const v4 = last.at(-1)?.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
	if (v4) {
		const b = v4.slice(1).map(Number);
		if (b.some((x) => x > 255)) return null;
		const groups = [((b[0] << 8) | b[1]).toString(16), ((b[2] << 8) | b[3]).toString(16)];
		if (tail.length) tail = [...tail.slice(0, -1), ...groups];
		else head = [...head.slice(0, -1), ...groups];
	}
	const missing = 8 - head.length - tail.length;
	if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
	const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
	if (!all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
	return all.map((g) => g.toLowerCase().padStart(4, '0'));
}

/**
 * The key of the one-job-per-client rule: an IPv4 address as it is, an IPv6 one by its /64
 * (one subscriber's whole network: a host can take any address in it at will). IPv4-mapped
 * IPv6 addresses count as their IPv4 address.
 */
export function ipKey(ip: string): string {
	const bare = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
	if (!bare.includes(':')) return bare;
	const g = expandV6(bare);
	if (!g) return bare.toLowerCase();
	if (g.slice(0, 5).every((x) => x === '0000') && g[5] === 'ffff') {
		const n = [g[6], g[7]].flatMap((x) => [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2), 16)]);
		return n.join('.');
	}
	return `${g.slice(0, 4).join(':')}::/64`;
}

/** An address of this machine: 127.0.0.0/8, ::1, or an IPv4-mapped 127.x. */
export function isLoopback(ip: string): boolean {
	const bare = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
	if (!bare.includes(':')) return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(bare);
	const g = expandV6(bare);
	if (!g) return false;
	if (g.slice(0, 7).every((x) => x === '0000') && g[7] === '0001') return true;
	return isLoopback(ipKey(bare)); // ::ffff:127.x.x.x
}

/** Headers a reverse proxy adds: a request with one of them did not come from this machine. */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'];

/** A page served from this machine (or no page at all: a script, a test). */
function localOrigin(req: Request): boolean {
	const origin = req.headers.get('origin');
	if (!origin) return true;
	try {
		const host = new URL(origin).hostname;
		return host === 'localhost' || isLoopback(host);
	} catch {
		return false;
	}
}

/**
 * A visitor on this machine (development: the site, the page and the backend on one computer),
 * whom the one-job-per-visitor rule leaves alone. It must come from a page on this machine (a
 * visitor of the site sends the site's origin, through any proxy). Without a trusted proxy, a
 * loopback peer counts only when the request carries no proxy header: a reverse proxy on this
 * machine makes every visitor's peer address 127.0.0.1. With one (`trustsProxy`: ADDRESS_HEADER
 * is set, and `ip` is the address it reports), that address must be loopback.
 */
export function isLocalClient(req: Request, ip: string, trustsProxy: boolean): boolean {
	if (!isLoopback(ip) || !localOrigin(req)) return false;
	return trustsProxy || !PROXY_HEADERS.some((h) => req.headers.has(h));
}

/**
 * The key the one-job-per-visitor rule counts `ip` by (ipKey), or null for a visitor on this
 * machine (isLocalClient), who has no limit.
 */
export function clientKey(req: Request, ip: string, trustsProxy: boolean): string | null {
	return isLocalClient(req, ip, trustsProxy) ? null : ipKey(ip);
}
