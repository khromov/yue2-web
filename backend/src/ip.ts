// The client's address, and the key the one-job-per-client rule counts by.

/**
 * The client IP: the TCP peer, or with `trustProxy` hops the X-Forwarded-For entry they added.
 * The header counts only from a peer that can be such a proxy, on this machine or a private
 * network: a client that reaches the server's port directly can't name its own address.
 */
export function clientIp(req: Request, peer: string | null, trustProxy: number): string | null {
	if (trustProxy > 0 && peer && isPrivate(peer)) {
		const chain = (req.headers.get('x-forwarded-for') ?? '')
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);
		// each trusted proxy appends the address it saw: the last `trustProxy` entries are theirs
		const at = chain.length - trustProxy;
		if (at >= 0) return chain[at] ?? null;
		// fewer entries than proxies: the request skipped one; fall back to the nearest entry
		if (chain.length) return chain[0] ?? null;
	}
	return peer;
}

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
		const groups = [((b[0]! << 8) | b[1]!).toString(16), ((b[2]! << 8) | b[3]!).toString(16)];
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
		const n = [g[6]!, g[7]!].flatMap((x) => [
			parseInt(x.slice(0, 2), 16),
			parseInt(x.slice(2), 16)
		]);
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

/** An IPv4 address in a.b.c.d form, as numbers; null otherwise. */
function v4(ip: string): number[] | null {
	const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
	const b = m?.slice(1).map(Number);
	return b && b.every((x) => x <= 255) ? b : null;
}

/**
 * An address a proxy in front of this server can have: this machine, a private network (RFC 1918,
 * carrier-grade NAT, IPv6 unique local) or a link-local one. Not one on the internet.
 */
export function isPrivate(ip: string): boolean {
	if (isLoopback(ip)) return true;
	const bare = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
	const b = v4(bare.includes(':') ? ipKey(bare) : bare); // IPv4-mapped IPv6 as its IPv4
	if (b) {
		const [x, y] = b as [number, number];
		return (
			x === 10 ||
			(x === 172 && y >= 16 && y < 32) ||
			(x === 192 && y === 168) ||
			(x === 100 && y >= 64 && y < 128) ||
			(x === 169 && y === 254)
		);
	}
	const g = expandV6(bare);
	if (!g) return false;
	const head = parseInt(g[0]!, 16);
	return (head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80; // fc00::/7, fe80::/10
}

/** Headers a reverse proxy adds: a request with one of them did not come from this machine. */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'];

/**
 * A page served from this machine (or no page at all: a script, a test), asking for this machine.
 * A page's requests to its own server carry no Origin: a site that points its own name here is
 * told by the Host.
 */
function localPage(req: Request): boolean {
	const origin = req.headers.get('origin');
	const host = req.headers.get('host');
	return (!origin || isLocalOrigin(origin)) && (host === null || isLocalOrigin(`http://${host}`));
}

/** An origin on this machine, on any port. */
export function isLocalOrigin(origin: string): boolean {
	try {
		const host = new URL(origin).hostname;
		return host === 'localhost' || isLoopback(host);
	} catch {
		return false;
	}
}

/**
 * A client on this machine (development: the app and the server on one computer), which the
 * one-job-per-client rule leaves alone. It must come from a page on this machine (a visitor of
 * the site sends the site's origin, through any proxy). Without trusted proxies, a loopback peer
 * counts only when the request carries no proxy header: a reverse proxy on this machine makes
 * every visitor's peer address 127.0.0.1. With trusted proxies, the client IP they report (in
 * X-Forwarded-For, from a private peer: clientIp) must be loopback.
 */
export function isLocalClient(req: Request, ip: string, trustProxy: number): boolean {
	if (!isLoopback(ip) || !localPage(req)) return false;
	if (trustProxy > 0 && req.headers.has('x-forwarded-for')) return true;
	return !PROXY_HEADERS.some((h) => req.headers.has(h));
}
