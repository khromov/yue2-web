// Where the form's settings are kept between visits (src/lib/ui/app.svelte.ts saves and restores
// them). Only settings that differ from the defaults are stored: the key's presence alone tells
// src/app.html, before the app loads, that the page will not look as prerendered, and to hold it
// until the app has restored them (src/lib/ui/hold.ts).

/** localStorage key of the saved settings; absent means the defaults. */
export const SETTINGS_KEY = 'yue2.settings.v1';

/** JSON with every object's keys sorted: equal values give equal text, whatever their key order. */
function canonicalJson(value: unknown): string {
	return JSON.stringify(value, (_key, v: unknown) =>
		v && typeof v === 'object' && !Array.isArray(v)
			? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
			: v
	);
}

/** Do these settings store the same? (Key order aside; undefined fields are not stored.) */
export function sameSettings(a: unknown, b: unknown): boolean {
	return canonicalJson(a) === canonicalJson(b);
}
