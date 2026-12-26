// What a Popover or a Menu hands to the button that opens it, and where one opens without a button.

/** `{#snippet trigger(props)}<IconButton {...props} … />{/snippet}` */
export interface TriggerProps {
	onclick: (e: MouseEvent) => void;
	onpointerdown: () => void;
	'aria-expanded': boolean;
	'aria-haspopup': 'dialog' | 'menu';
	'aria-controls': string;
}

export interface Point {
	x: number;
	y: number;
}

/**
 * For `oncontextmenu`: hands over where a menu is to open (`at` of Menu and Popover), once one can.
 * On a Mac it is asked for as the button goes down, and Firefox closes what opened meanwhile when
 * the button comes up: so it waits for that. From the keyboard there is no pointer: then it is the
 * element's lower edge.
 */
export const underPointer = (open: (at: Point) => void) => (e: MouseEvent) => {
	e.preventDefault();
	let at = { x: e.clientX, y: e.clientY };
	if (!at.x && !at.y) {
		const box = (e.currentTarget as Element).getBoundingClientRect();
		at = { x: box.left + 8, y: box.bottom };
	}
	if (e.buttons) addEventListener('pointerup', () => setTimeout(() => open(at)), { once: true });
	else open(at);
};
