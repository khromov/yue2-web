import { describe, expect, test } from 'bun:test';
import { hostAllowed, originAllowed } from '../src/origin';

const from = (origin: string | null, host = '127.0.0.1:8787') =>
	new Request('http://127.0.0.1:8787/api/jobs', {
		headers: { Host: host, ...(origin && { Origin: origin }) }
	});

describe('originAllowed', () => {
	const allowed = (req: Request, origins: string[], site = false) =>
		originAllowed(req, { origins, site });

	test('a list names its origins; no Origin is no other site’s page', () => {
		const list = ['https://app.example'];
		expect(allowed(from('https://app.example'), list)).toBe(true);
		expect(allowed(from('https://evil.example'), list)).toBe(false);
		expect(allowed(from(null), list)).toBe(true);
		expect(allowed(from('https://evil.example'), ['*'])).toBe(true);
		expect(allowed(from('null'), list)).toBe(false);
		expect(allowed(from('null'), list, true)).toBe(false);
	});

	test('the page this server served may always call it, if it serves any', () => {
		const own = from('https://songs.example', 'songs.example');
		expect(allowed(own, ['https://app.example'], true)).toBe(true);
		expect(allowed(own, ['https://app.example'], false)).toBe(false);
		// the same name on another port is another server
		expect(allowed(from('https://songs.example:81', 'songs.example'), [], true)).toBe(false);
	});

	test('"local" lets in this machine’s pages', () => {
		for (const o of ['http://localhost:5173', 'http://127.0.0.1:8787', 'http://[::1]:8787'])
			expect(allowed(from(o), ['local'])).toBe(true);
		expect(allowed(from('https://evil.example'), ['local'], true)).toBe(false);
	});
});

describe('hostAllowed', () => {
	const allowed = (host: string, origins: string[], local = false) =>
		hostAllowed(from(null, host), { origins, local }, 'studio.local');

	test('a person’s own server goes by its addresses and its own name', () => {
		for (const origins of [['local'], ['https://app.example']]) {
			// a tablet in the same house asks for the server's address or its Bonjour name
			for (const host of ['localhost:8787', '127.0.0.1', '[::1]:8787', '192.168.1.5:8787'])
				expect(allowed(host, origins, true), host).toBe(true);
			expect(allowed('Studio.local:8787', origins, true)).toBe(true);
			// a site that points its name here, or another machine of the network that does
			for (const host of ['evil.example:8787', 'evil.local:8787', 'studio.local.evil.example', ''])
				expect(allowed(host, origins, true), host).toBe(false);
		}
		expect(allowed('evil.example', ['local'])).toBe(false);
	});

	test('and by that of an origin it was told of', () => {
		const origins = ['local', 'https://studio.home.example'];
		expect(allowed('studio.home.example', origins, true)).toBe(true);
		expect(allowed('other.home.example', origins, true)).toBe(false);
	});

	test('a server for others goes by any name', () => {
		expect(allowed('songs.example', ['https://app.example'])).toBe(true);
		expect(allowed('songs.example', ['*'], true)).toBe(true);
	});
});
