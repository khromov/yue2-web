// The form's settings between visits (src/lib/ui/app.svelte.ts saves and restores them), stored
// as a diff against the defaults: only the fields that differ, nested objects field by field.
// A field left at its default follows the defaults of later versions, and the key exists only
// when something differs: src/app.html reads that alone, before the app loads, to hold the page
// until the app has restored them (src/lib/ui/hold.ts).

import { DEFAULT_ENGINE } from '../engines';
import type { Selection } from '../yue2/pipeline';
import { defaultRequest, validateRequest, type GenerateRequest } from '../yue2/request';

/** localStorage key of the saved settings; absent means the defaults. */
export const SETTINGS_KEY = 'yue2.settings.v1';

export type Mode = 'simple' | 'pro';

export interface Settings {
	mode: Mode;
	selection: Selection;
	request: GenerateRequest;
	keepSeeds: boolean;
}

export function defaultSelection(): Selection {
	return { engine: DEFAULT_ENGINE, model: 'ftw-4.6b', weights: 'Q6_K', decoder: 'rs-x3-v1' };
}

/** A first visit's settings: the ones the page is prerendered with. */
export function defaultSettings(): Settings {
	return {
		mode: 'simple',
		selection: defaultSelection(),
		request: defaultRequest(),
		keepSeeds: false
	};
}

const isObject = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON with every object's keys sorted: equal values give equal text, whatever their key order. */
function canonicalJson(value: unknown): string | undefined {
	return JSON.stringify(value, (_key, v: unknown) =>
		isObject(v)
			? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
			: v
	);
}

/**
 * What to store: the fields of `value` that differ from `defaults` once stored as JSON (NaN and
 * null alike), nested objects field by field; undefined when nothing differs. Fields the defaults
 * lack, or left undefined, are not stored (restoring drops unknown fields too).
 */
export function settingsDiff(value: unknown, defaults: unknown): unknown {
	if (value === undefined) return undefined;
	if (isObject(value) && isObject(defaults)) {
		const diff: Record<string, unknown> = {};
		for (const key of Object.keys(defaults)) {
			if (!Object.hasOwn(value, key)) continue;
			const changed = settingsDiff(value[key], defaults[key]);
			if (changed !== undefined) diff[key] = changed;
		}
		return Object.keys(diff).length > 0 ? diff : undefined;
	}
	return canonicalJson(value) === canonicalJson(defaults) ? undefined : value;
}

/**
 * Stored settings (a diff, or a whole copy saved before diffs) over the current defaults: their
 * fields only, nested objects field by field. Unknown fields are dropped, and a stored value that
 * isn't an object where the defaults have one is ignored. The values themselves are the caller's
 * to check.
 */
export function mergeSettings<T>(defaults: T, stored: unknown): T {
	if (!isObject(defaults)) return (stored === undefined ? defaults : stored) as T;
	if (!isObject(stored)) return defaults;
	const merged: Record<string, unknown> = { ...defaults };
	for (const key of Object.keys(defaults)) {
		if (Object.hasOwn(stored, key)) merged[key] = mergeSettings(defaults[key], stored[key]);
	}
	return merged as T;
}

/**
 * A restored request, field by field: a field that is not valid (with the defaults around it)
 * keeps its default, the rest stay; the defaults if the fields together still aren't valid. A
 * blank style and lyrics are fine here: the form may be left empty.
 */
export function validRequest(merged: GenerateRequest, defaults: GenerateRequest): GenerateRequest {
	const valid = (r: GenerateRequest) =>
		validateRequest({
			...r,
			style: typeof r.style === 'string' && !r.style.trim() ? 'x' : r.style
		}) === null;
	const request: Record<string, unknown> = { ...merged };
	for (const key of Object.keys(defaults) as (keyof GenerateRequest)[]) {
		if (!valid({ ...defaults, [key]: merged[key] })) request[key] = defaults[key];
	}
	return valid(request as unknown as GenerateRequest)
		? (request as unknown as GenerateRequest)
		: defaults;
}
