export function formatBytes(n: number): string {
	if (!Number.isFinite(n) || n <= 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	const i = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1000))));
	const v = n / 1000 ** i;
	return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(v >= 10 ? 1 : 2)} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '–';
	const s = Math.round(seconds);
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const r = s % 60;
	if (h) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
	return `${m}:${String(r).padStart(2, '0')}`;
}

export function formatMs(ms: number | undefined): string {
	if (ms === undefined || !Number.isFinite(ms)) return '–';
	if (ms < 1000) return `${ms.toFixed(0)} ms`;
	return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`;
}

export function slug(text: string, max = 48): string {
	return (
		text
			.toLowerCase()
			.normalize('NFC') // keep letters whole (é, が): file names handle Unicode
			.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
			.slice(0, max)
			.replace(/^-+|-+$/g, '') || 'song'
	);
}
