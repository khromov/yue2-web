// The client's address, and the key the one-job-per-client rule counts by.

/** The client IP: the TCP peer, or with `trustProxy` hops the X-Forwarded-For entry they added. */
export function clientIp(req: Request, peer: string | null, trustProxy: number): string | null {
	if (trustProxy > 0) {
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

/** Headers a reverse proxy adds: a request with one of them did not come from this machine. */
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip'];

/**
 * A client on this machine (development: the app and the server on one computer), which the
 * one-job-per-client rule leaves alone. Without trusted proxies, a loopback peer counts only when
 * the request carries no proxy header: a reverse proxy on this machine makes every visitor's
 * peer address 127.0.0.1. With trusted proxies, the client IP they report must be loopback.
 */
export function isLocalClient(req: Request, ip: string, trustProxy: number): boolean {
	if (!isLoopback(ip)) return false;
	return trustProxy > 0 || !PROXY_HEADERS.some((h) => req.headers.has(h));
}
