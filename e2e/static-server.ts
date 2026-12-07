// Serves a static build the way GitHub Pages does, for the e2e tests of the production base
// path: under one base path, `.html` optional, `404.html` for anything else, `max-age=600` with
// ETags (revalidation answers 304).
//
//   node e2e/static-server.ts <build dir> <base path> <port>
//
// The build directory is first moved aside (to node_modules/.cache), so that the next
// `npm run build` (playwright.config.ts builds the root variant after this one) can't change
// what is served.

import { createReadStream, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';

const [from, base, port] = process.argv.slice(2);
if (!from || !base?.startsWith('/') || base.endsWith('/') || !port) {
	throw new Error('Usage: node e2e/static-server.ts <build dir> </base path> <port>');
}

const root = resolve('node_modules/.cache/yue2-web-e2e', encodeURIComponent(base));
rmSync(root, { recursive: true, force: true });
mkdirSync(dirname(root), { recursive: true });
renameSync(from, root);

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.txt': 'text/plain; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.wasm': 'application/wasm',
	'.woff2': 'font/woff2'
};

/** The file for a path under the base: as is, with `.html`, or the directory's index.html. */
function find(path: string): string | null {
	const full = join(root, path);
	if (full !== root && !full.startsWith(root + sep)) return null;
	for (const candidate of [full, `${full}.html`, join(full, 'index.html')]) {
		try {
			if (statSync(candidate).isFile()) return candidate;
		} catch {
			// not there
		}
	}
	return null;
}

createServer((req, res) => {
	let pathname: string;
	try {
		pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
	} catch {
		res.writeHead(400).end();
		return;
	}
	if (pathname === base) {
		res.writeHead(301, { Location: `${base}/` }).end();
		return;
	}
	const found = pathname.startsWith(`${base}/`) ? find(pathname.slice(base.length)) : null;
	const file = found ?? join(root, '404.html');
	const stat = statSync(file);
	const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
	const headers = {
		'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
		'Cache-Control': 'max-age=600',
		ETag: etag
	};
	if (found && req.headers['if-none-match'] === etag) {
		res.writeHead(304, headers).end();
		return;
	}
	res.writeHead(found ? 200 : 404, headers);
	createReadStream(file).pipe(res);
}).listen(Number(port), () => {
	console.log(`Serving ${root} at http://localhost:${port}${base}/`);
});
