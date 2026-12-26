// The built site from the same origin as the API (SERVE_SITE), served as GitHub Pages serves it:
// `.html` left out of an address, a folder's index.html, 404.html for anything else. Its pages say
// in their head that this server makes songs (SERVER_META, which the page's client looks for).

import { realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { SERVER_META } from '../../src/lib/remote/client';

/**
 * What a developer page's address (/dev/…) gets. Those pages work by themselves when opened on
 * localhost, downloads and GPU included, and any site can send a visitor there. It is no 404, since
 * the build's service worker, which keeps every page for use offline, installs only if it gets all.
 */
const NO_DEV =
	'<!doctype html><title>YuE2</title>The developer pages are only on the dev server (bun run dev).';

const MARK = `<meta name="${SERVER_META}" content="here" />`;

async function isFile(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}

export class Site {
	private constructor(private root: string) {}

	/** Throws when `dir` holds no build. */
	static async open(dir: string): Promise<Site> {
		if (!(await isFile(join(dir, 'index.html'))))
			throw new Error(`SERVE_SITE: no index.html in ${dir} (bun run build makes build/).`);
		return new Site(await realpath(dir));
	}

	/** The file for a path; `redirect`: a folder's page, asked for without its last slash. */
	private async find(path: string): Promise<{ file: string; redirect?: boolean } | null> {
		// no hidden file (.env, .git), no climbing out with an encoded slash; Windows' separator too
		const parts = path.split('/').slice(1);
		if (parts.some((p) => (p.startsWith('.') && p !== '.well-known') || /[\\\0]/.test(p)))
			return null;
		// nor "//folder": sent on to "//folder/", a browser would look for a host of that name
		if (parts.slice(0, -1).includes('')) return null;
		const full = join(this.root, ...parts);
		const folder = path.endsWith('/');
		const candidates = folder
			? [{ file: join(full, 'index.html') }]
			: [
					{ file: full },
					{ file: `${full}.html` },
					{ file: join(full, 'index.html'), redirect: true }
				];
		for (const c of candidates) {
			if (!(await isFile(c.file))) continue;
			// a link that leads out of the site is none of its files
			return (await realpath(c.file)).startsWith(this.root + sep) ? c : null;
		}
		return null;
	}

	async serve(req: Request): Promise<Response> {
		const url = new URL(req.url);
		let path: string;
		try {
			path = decodeURIComponent(url.pathname);
		} catch {
			return new Response('Bad request', { status: 400 });
		}
		// by itself or in 404.html, whose app opens the page of the address
		if (/^\/+dev(\/|$)/i.test(path))
			return new Response(NO_DEV, {
				headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }
			});
		const found = await this.find(path);
		if (found?.redirect)
			return new Response(null, {
				status: 301,
				headers: { Location: `${url.pathname}/${url.search}` }
			});
		const file = Bun.file(found?.file ?? join(this.root, '404.html'));
		if (!found && !(await file.exists())) return new Response('Not found', { status: 404 });
		const etag = `"${file.size.toString(16)}-${Math.floor(file.lastModified).toString(16)}"`;
		const headers = {
			'Content-Type': file.type,
			// the content-hashed files never change; the rest is asked about each time, for a new build.
			// So is what isn't there: a build under way may put it back, under the same name
			'Cache-Control':
				found && path.startsWith('/_app/immutable/')
					? 'public, max-age=31536000, immutable'
					: 'no-cache',
			ETag: etag
		};
		if (found && req.headers.get('if-none-match') === etag)
			return new Response(null, { status: 304, headers });
		const status = found ? 200 : 404;
		if (!file.type.startsWith('text/html')) return new Response(file, { status, headers });
		const html = (await file.text()).replace(/<head[^>]*>/i, (head) => head + MARK);
		return new Response(html, { status, headers });
	}
}
