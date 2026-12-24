/** Bundles the page, serves it, and draws its frames in headless Chromium on the GPU. */
import { chromium } from 'playwright';

const root = new URL('../', import.meta.url).pathname;

export async function openStage(width: number, height: number) {
	const built = await Bun.build({
		entrypoints: [`${root}src/main.ts`],
		target: 'browser',
		sourcemap: 'inline'
	});
	if (!built.success) throw new AggregateError(built.logs, 'The page does not build');
	const script = await built.outputs[0].text();
	let take: ((pixels: Uint8Array) => void) | undefined;
	const server = Bun.serve({
		port: 0,
		hostname: '127.0.0.1',
		maxRequestBodySize: 64 * 1024 * 1024,
		async fetch(request) {
			const path = decodeURIComponent(new URL(request.url).pathname);
			if (path === '/frame') {
				take?.(new Uint8Array(await request.arrayBuffer()));
				return new Response('ok');
			}
			if (path === '/') return new Response(Bun.file(`${root}src/index.html`));
			if (path === '/main.js')
				return new Response(script, { headers: { 'content-type': 'text/javascript' } });
			if (path.startsWith('/fonts/') && !path.includes('..'))
				return new Response(Bun.file(root + path.slice(1)));
			return new Response('Not found', { status: 404 });
		}
	});
	const browser = await chromium.launch({
		args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
	});
	const page = await browser.newPage();
	page.on('pageerror', (e) => console.error('page:', e.message));
	const said = new Set<string>();
	page.on('console', (m) => {
		const text = m.text().slice(0, 1500);
		if ((m.type() !== 'error' && m.type() !== 'warning') || said.has(text)) return;
		said.add(text);
		console.error('page:', text);
	});
	await page.goto(server.url.href);
	const gpu = await page.evaluate(([w, h]) => window.promo.open(w, h), [width, height] as const);
	return {
		gpu,
		/** The pixels at `time`, RGBA, bottom row first. */
		async frame(time: number, quality = 1) {
			const got = Promise.withResolvers<Uint8Array>();
			take = got.resolve;
			await page.evaluate(([t, q]) => window.promo.frame(t, q, '/frame'), [time, quality] as const);
			return got.promise;
		},
		async close() {
			await browser.close();
			await server.stop(true);
		}
	};
}
