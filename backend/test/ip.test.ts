import { describe, expect, test } from 'bun:test';
import { clientIp, ipKey } from '../src/ip';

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
