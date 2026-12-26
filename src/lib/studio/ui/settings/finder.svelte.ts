// The search field of the Settings page, and which of its rows it leaves: every row (Row.svelte)
// says here what is on it.

import { createContext } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { settingsTexts } from '../../i18n/settings';
import { find, type Findable } from './search';

export const GROUPS = [
	'place',
	'model',
	'stems',
	'making',
	'fine',
	'playing',
	'storage',
	'language',
	'about'
] as const;
export type GroupId = (typeof GROUPS)[number];

export const groupName = (id: GroupId): string => settingsTexts.t(`group.${id}`);

export type FindableRow = Findable<GroupId>;

export class Finder {
	query = $state('');
	private readonly rows = new SvelteSet<FindableRow>();
	readonly active = $derived(this.query.trim() !== '');
	private readonly found: ReadonlySet<FindableRow> = $derived(
		this.active ? find(this.query, [...this.rows], groupName) : this.rows
	);
	readonly count = $derived(this.found.size);

	/** For an effect: gives back what takes the row out again. */
	add(row: FindableRow): () => void {
		this.rows.add(row);
		return () => this.rows.delete(row);
	}

	shows(row: FindableRow): boolean {
		return !this.active || this.found.has(row);
	}

	showsGroup(id: GroupId): boolean {
		return !this.active || [...this.found].some((row) => row.group === id);
	}
}

export const [getFinder, setFinder] = createContext<Finder>();
export const [getGroup, setGroup] = createContext<() => GroupId>();
