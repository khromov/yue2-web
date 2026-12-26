// The entries of a Menu.svelte.

import type { StemKind } from '../../model';
import type { IconName } from './icons';

export interface MenuItem {
	label: string;
	onselect: () => void;
	icon?: IconName;
	/** The icon and the mark in a stem's colour. */
	stem?: StemKind;
	/** Shown at the right: "mod+d" (shortcuts.ts). The menu doesn't listen for it. */
	shortcut?: string;
	/** One of several, or on and off: a tick when true. */
	checked?: boolean;
	/** One line under the label: what it does, or why it can't be used. */
	note?: string;
	disabled?: boolean;
	/** Takes something away. */
	danger?: boolean;
}

/** null is a line between groups, a text alone the name of the group that follows. */
export type MenuEntry = MenuItem | { heading: string } | null;

export const isItem = (e: MenuEntry): e is MenuItem => e !== null && 'label' in e;
