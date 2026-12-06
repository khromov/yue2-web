// OPFS download probe: the shared storage.ts download of one file, with its progress over time.

import { clearCache, openSource } from '../../../lib/yue2/storage';

export async function opfsProbe(urls: { url: string; size: number }[], clear = true) {
	const out: unknown[] = [];
	for (const { url, size } of urls) {
		const marks: [number, number][] = [];
		const t0 = performance.now();
		try {
			const src = await openSource(url, {
				size,
				onProgress: (n) => marks.push([Math.round(performance.now() - t0), n])
			});
			out.push({
				url,
				ok: true,
				size: src.size,
				ms: performance.now() - t0,
				marks: marks.filter((_, i) => i % 10 === 0)
			});
		} catch (e) {
			out.push({ url, ok: false, error: String(e), ms: performance.now() - t0, marks });
		}
	}
	if (clear) await clearCache().catch(() => {});
	return out;
}
