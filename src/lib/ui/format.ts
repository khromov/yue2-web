import { fixed, locale, translate } from '../i18n/i18n.svelte';
import type { Locale } from '../i18n/locales';

const BYTE_UNITS = ['unit.B', 'unit.KB', 'unit.MB', 'unit.GB', 'unit.TB'] as const;

/** Bytes in decimal units, written the UI language's way (3.77 GB, 3,77 GB, 3,77 ГБ). */
export function formatBytes(n: number, loc: Locale = locale()): string {
	if (!Number.isFinite(n) || n <= 0) return `0 ${translate(loc, 'unit.B')}`;
	const i = Math.max(0, Math.min(BYTE_UNITS.length - 1, Math.floor(Math.log(n) / Math.log(1000))));
	const v = n / 1000 ** i;
	const digits = v >= 100 || i === 0 ? 0 : v >= 10 ? 1 : 2;
	return `${fixed(v, digits, loc)} ${translate(loc, BYTE_UNITS[i])}`;
}

/** A length of time as m:ss or h:mm:ss (the same in every language). */
export function formatDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) return '–';
	const s = Math.round(seconds);
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const r = s % 60;
	if (h) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
	return `${m}:${String(r).padStart(2, '0')}`;
}

export function formatMs(ms: number | undefined, loc: Locale = locale()): string {
	if (ms === undefined || !Number.isFinite(ms)) return '–';
	if (ms < 1000) return translate(loc, 'unit.ms', { value: fixed(ms, 0, loc) });
	return translate(loc, 'unit.s', { value: fixed(ms / 1000, ms < 10000 ? 2 : 1, loc) });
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
