import { describe, expect, test } from 'bun:test';
import { clientIp, ipKey, isLocalClient, isLoopback, isPrivate } from '../src/ip';

const req = (xff?: string) =>
	new Request('http://x/', { headers: xff ? { 'x-forwarded-for': xff } : {} });

describe('clientIp', () => {
	test('uses the TCP peer and ignores the header without trusted proxies', () => {
		expect(clientIp(req('1.1.1.1'), '9.9.9.9', 0)).toBe('9.9.9.9');
	});
	test('takes the entry the trusted proxies added, not what the client wrote', () => {
		// the client sent "6.6.6.6", one proxy appended the real peer
		expect(clientIp(req('6.6.6.6, 1.2.3.4'), '10.0.0.1', 1)).toBe('1.2.3.4');
		expect(clientIp(req('6.6.6.6, 1.2.3.4, 10.0.0.2'), '10.0.0.1', 2)).toBe('1.2.3.4');
	});
	test('falls back to the peer when no header is there', () => {
		expect(clientIp(req(), '9.9.9.9', 1)).toBe('9.9.9.9');
	});
});

describe('ipKey', () => {
	test('keeps IPv4 as it is', () => {
		expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
	});
	test('groups IPv6 by its /64', () => {
		const a = ipKey('2001:db8:1:2:aaaa::1');
		expect(a).toBe('2001:0db8:0001:0002::/64');
		expect(ipKey('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe(a);
		expect(ipKey('2001:db8:1:3::1')).not.toBe(a);
		expect(ipKey('[2001:DB8:1:2::9]')).toBe(a);
	});
	test('reads IPv4-mapped IPv6 as IPv4', () => {
		expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
		expect(ipKey('::ffff:cb00:7107')).toBe('203.0.113.7');
	});
	test('handles :: and loopback', () => {
		expect(ipKey('::1')).toBe('0000:0000:0000:0000::/64');
		expect(ipKey('fe80::1%en0')).toBe('fe80:0000:0000:0000::/64');
	});
});

describe('isLoopback', () => {
	test('knows this machine’s addresses, in every spelling', () => {
		for (const ip of [
			'127.0.0.1',
			'127.1.2.3',
			'::1',
			'[::1]',
			'0:0:0:0:0:0:0:1',
			'::ffff:127.0.0.1'
		])
			expect(isLoopback(ip), ip).toBe(true);
		for (const ip of [
			'10.0.0.1',
			'128.0.0.1',
			'::2',
			'::',
			'2001:db8::1',
			'::ffff:10.0.0.1',
			'unknown'
		])
			expect(isLoopback(ip), ip).toBe(false);
	});
});

describe('isLocalClient (no one-job limit)', () => {
	test('a loopback peer without proxy headers: this machine', () => {
		expect(isLocalClient(req(), '127.0.0.1', 0)).toBe(true);
		expect(isLocalClient(req(), '::1', 0)).toBe(true);
	});
	test('a loopback peer that came through a proxy: a visitor, limited', () => {
		expect(isLocalClient(req('203.0.113.7'), '127.0.0.1', 0)).toBe(false);
		const forwarded = new Request('http://x/', { headers: { forwarded: 'for=203.0.113.7' } });
		expect(isLocalClient(forwarded, '127.0.0.1', 0)).toBe(false);
	});
	test('with trusted proxies, the client they report decides', () => {
		expect(isLocalClient(req('127.0.0.1'), '127.0.0.1', 1)).toBe(true);
		expect(isLocalClient(req('203.0.113.7'), '203.0.113.7', 1)).toBe(false);
	});
});

describe('isPrivate (where a proxy can be)', () => {
	test('this machine, private networks, link-local; not the internet', () => {
		for (const ip of [
			'127.0.0.1',
			'::1',
			'10.1.2.3',
			'172.16.0.1',
			'172.31.255.255',
			'192.168.1.1',
			'100.64.0.1',
			'169.254.1.1',
			'fd00::1',
			'fe80::1',
			'::ffff:192.168.1.1'
		])
			expect(isPrivate(ip), ip).toBe(true);
		for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:db8::1', '::ffff:8.8.8.8'])
			expect(isPrivate(ip), ip).toBe(false);
	});
});

describe('trusting X-Forwarded-For', () => {
	test('only from a peer that can be a proxy: a client on the internet can’t name its address', () => {
		expect(clientIp(req('127.0.0.1'), '203.0.113.9', 1)).toBe('203.0.113.9');
		expect(isLocalClient(req('127.0.0.1'), clientIp(req('127.0.0.1'), '203.0.113.9', 1)!, 1)).toBe(
			false
		);
		expect(clientIp(req('203.0.113.7'), '10.0.0.2', 1)).toBe('203.0.113.7');
	});
	test('a visitor of the site is never local, whatever the proxy adds', () => {
		const visitor = new Request('http://x/', { headers: { origin: 'https://site.example' } });
		expect(isLocalClient(visitor, '127.0.0.1', 0)).toBe(false);
		const dev = new Request('http://x/', { headers: { origin: 'http://localhost:5173' } });
		expect(isLocalClient(dev, '127.0.0.1', 0)).toBe(true);
	});
	test('a site that points its own name at this machine is not local: its GETs have no Origin', () => {
		const ask = (host: string) => new Request('http://x/', { headers: { host } });
		expect(isLocalClient(ask('rebound.example:8787'), '127.0.0.1', 0)).toBe(false);
		for (const host of ['localhost:8787', '127.0.0.1:8787', '[::1]:8787'])
			expect(isLocalClient(ask(host), '127.0.0.1', 0), host).toBe(true);
	});
	test('with trusted proxies but no X-Forwarded-For, a proxy header still means a visitor', () => {
		const realIp = new Request('http://x/', { headers: { 'x-real-ip': '203.0.113.7' } });
		expect(isLocalClient(realIp, '127.0.0.1', 1)).toBe(false);
	});
});
