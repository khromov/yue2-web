// Keys a tab has of its own, for the list of shortcuts: the tab listens for them itself, in its own
// component. A component says them while it is there:
//
//   $effect(() => showKeys('stems', [{ keys: 's', text: () => t('keys.split') }]));

import { untrack } from 'svelte';
import { TABS, type TabId } from '../../state/address';

export interface KeyLine {
	/** As in kit/shortcuts.ts; several for one line. */
	keys: string | readonly string[];
	text: () => string;
}

let shown = $state.raw<readonly { tab: TabId; lines: readonly KeyLine[] }[]>([]);

/** Shows them until the function it returns is called. */
export function showKeys(tab: TabId, lines: readonly KeyLine[]): () => void {
	const own = { tab, lines };
	// an effect that shows them is not to be told of them
	untrack(() => (shown = [...shown, own]));
	return () => untrack(() => (shown = shown.filter((x) => x !== own)));
}

/** One group for each tab that has said any, whatever part of it said them. */
export const tabKeys = () =>
	TABS.map((tab) => ({
		tab,
		lines: shown.filter((x) => x.tab === tab).flatMap((x) => x.lines)
	})).filter((x) => x.lines.length > 0);
