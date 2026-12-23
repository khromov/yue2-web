import { describe, expect, it } from 'vitest';
import { clientKey, ipKey, isLocalClient, isLoopback } from './ip';

const req = (headers: Record<string, string> = {}) => new Request('http://x/', { headers });

describe('ipKey', () => {
	it('keeps IPv4 as it is', () => {
		expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
	});
	it('groups IPv6 by its /64', () => {
		const a = ipKey('2001:db8:1:2:aaaa::1');
		expect(a).toBe('2001:0db8:0001:0002::/64');
		expect(ipKey('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe(a);
		expect(ipKey('2001:db8:1:3::1')).not.toBe(a);
		expect(ipKey('[2001:DB8:1:2::9]')).toBe(a);
	});
	it('reads IPv4-mapped IPv6 as IPv4', () => {
		expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
		expect(ipKey('::ffff:cb00:7107')).toBe('203.0.113.7');
	});
	it('handles :: and loopback', () => {
		expect(ipKey('::1')).toBe('0000:0000:0000:0000::/64');
		expect(ipKey('fe80::1%en0')).toBe('fe80:0000:0000:0000::/64');
	});
});

describe('isLoopback', () => {
	it('knows this machine’s addresses, in every spelling', () => {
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
	it('a loopback peer without proxy headers: this machine', () => {
		expect(isLocalClient(req(), '127.0.0.1', false)).toBe(true);
		expect(isLocalClient(req(), '::1', false)).toBe(true);
	});
	it('a loopback peer that came through a proxy: a visitor, limited', () => {
		expect(isLocalClient(req({ 'x-forwarded-for': '203.0.113.7' }), '127.0.0.1', false)).toBe(
			false
		);
		expect(isLocalClient(req({ forwarded: 'for=203.0.113.7' }), '127.0.0.1', false)).toBe(false);
		expect(isLocalClient(req({ 'x-real-ip': '203.0.113.7' }), '127.0.0.1', false)).toBe(false);
	});
	it('behind a trusted proxy, the address it reports decides', () => {
		expect(isLocalClient(req({ 'x-forwarded-for': '127.0.0.1' }), '127.0.0.1', true)).toBe(true);
		expect(isLocalClient(req({ 'x-forwarded-for': '203.0.113.7' }), '203.0.113.7', true)).toBe(
			false
		);
	});
	it('a visitor of the site is never local, whatever the proxy adds', () => {
		expect(isLocalClient(req({ origin: 'https://kernel.band' }), '127.0.0.1', false)).toBe(false);
		expect(isLocalClient(req({ origin: 'https://kernel.band' }), '127.0.0.1', true)).toBe(false);
		expect(isLocalClient(req({ origin: 'http://localhost:5173' }), '127.0.0.1', false)).toBe(true);
	});
});

describe('clientKey', () => {
	it('is null on this machine, the address’s key elsewhere', () => {
		expect(clientKey(req(), '127.0.0.1', false)).toBeNull();
		expect(clientKey(req(), '203.0.113.7', false)).toBe('203.0.113.7');
		expect(clientKey(req(), '2001:db8:1:2::5', false)).toBe('2001:0db8:0001:0002::/64');
	});
});
