// The studio in the page's address: ?tab=stems&project=<id>, beside whatever else is there
// (?mock). The first tab and nothing open need no word.

export const TABS = ['song', 'stems', 'record', 'levels', 'export', 'settings'] as const;
export type TabId = (typeof TABS)[number];
/** The one shown where none is named. */
export const FIRST_TAB: TabId = 'song';

export interface Address {
	/** null: it names none. */
	tab: TabId | null;
	project: string | null;
}

export function readAddress(search: string): Address {
	const query = new URLSearchParams(search);
	const tab = query.get('tab');
	return {
		tab: TABS.find((t) => t === tab) ?? null,
		project: query.get('project') || null
	};
}

/** The query with the studio's words in it; '' when none is left. */
export function writeAddress(search: string, { tab, project }: Address): string {
	const query = new URLSearchParams(search);
	const set = (key: string, value: string | null) =>
		value === null ? query.delete(key) : query.set(key, value);
	set('project', project);
	set('tab', tab === FIRST_TAB ? null : tab);
	const text = query
		.toString()
		// as it was typed: ?mock, not ?mock=
		.replace(/=(?=&|$)/g, '');
	return text ? `?${text}` : '';
}
