// The pages of the studio in the order a song is made, and how each is loaded: when it is first
// opened, and quietly ahead of that once the page has nothing else to do.

import type { Component } from 'svelte';
import type { TabId } from '../../state/address';
import type { IconName } from '../kit/icons';

/** The five of the bar, on the keys 1 to 5; Settings stands apart from them. */
export const STEPS = ['song', 'stems', 'record', 'levels', 'export'] as const;

export const TAB_ICONS: Record<TabId, IconName> = {
	song: 'note',
	stems: 'stems',
	record: 'microphone',
	levels: 'levels',
	export: 'download',
	settings: 'settings'
};

/** A tab gets nothing: all it needs is in the studio's state. */
const LOADERS: Record<TabId, () => Promise<{ default: Component }>> = {
	song: () => import('../song/Song.svelte'),
	stems: () => import('../stems/StemsTab.svelte'),
	record: () => import('../record/RecordTab.svelte'),
	levels: () => import('../levels/Levels.svelte'),
	export: () => import('../export/Export.svelte'),
	settings: () => import('../settings/Settings.svelte')
};

const loaded = new Map<TabId, Component>();

/** One that is there already: it is shown without a moment of nothing. */
export const tabThere = (tab: TabId): Component | null => loaded.get(tab) ?? null;

export async function loadTab(tab: TabId): Promise<Component> {
	const there = loaded.get(tab);
	if (there) return there;
	const { default: component } = await LOADERS[tab]();
	loaded.set(tab, component);
	return component;
}

/** The others, one after the other, while nothing else goes on. Failures are for who opens them. */
export function loadAhead() {
	const wait = globalThis.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 500));
	const left = (Object.keys(TAB_ICONS) as TabId[]).filter((tab) => !loaded.has(tab));
	const next = () => {
		const tab = left.shift();
		if (tab) wait(() => void loadTab(tab).then(next, next));
	};
	next();
}
