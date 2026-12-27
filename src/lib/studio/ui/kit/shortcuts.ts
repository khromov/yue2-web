// Keyboard shortcuts, written once: "mod+shift+z" is ⇧⌘Z on a Mac and Ctrl+Shift+Z elsewhere.
// Parts are joined by "+": mod, shift, alt, and one key by its name (KeyboardEvent.key in lower
// case; "space", "plus").

const NAMES: Record<string, string> = {
	space: 'Space',
	plus: '+',
	arrowleft: '←',
	arrowright: '→',
	arrowup: '↑',
	arrowdown: '↓',
	backspace: '⌫',
	delete: 'Del',
	escape: 'Esc',
	enter: '↵'
};
const KEYS: Record<string, string> = { space: ' ', plus: '+' };

/** In the browser only (not while rendering: the page is prerendered for everybody). */
export function isMac(): boolean {
	return /mac|iphone|ipad/i.test(navigator.platform);
}

function parts(shortcut: string) {
	const all = shortcut.toLowerCase().split('+');
	const key = all[all.length - 1];
	return { key, mod: all.includes('mod'), shift: all.includes('shift'), alt: all.includes('alt') };
}

/** The keys to show, one text each. */
export function shortcutKeys(shortcut: string, mac: boolean): string[] {
	const { key, mod, shift, alt } = parts(shortcut);
	const name =
		NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));
	return mac
		? [...(alt ? ['⌥'] : []), ...(shift ? ['⇧'] : []), ...(mod ? ['⌘'] : []), name]
		: [...(mod ? ['Ctrl'] : []), ...(alt ? ['Alt'] : []), ...(shift ? ['Shift'] : []), name];
}

/** As one text, for a tooltip: "⇧⌘Z", "Ctrl+Shift+Z". */
export function shortcutText(shortcut: string, mac: boolean): string {
	return shortcutKeys(shortcut, mac).join(mac ? '' : '+');
}

/** For aria-keyshortcuts. */
export function ariaShortcut(shortcut: string, mac: boolean): string {
	const { key, mod, shift, alt } = parts(shortcut);
	const named = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
	return [
		...(mod ? [mac ? 'Meta' : 'Control'] : []),
		...(alt ? ['Alt'] : []),
		...(shift ? ['Shift'] : []),
		named.replace(/^Arrow(.)/, (_, c: string) => `Arrow${c.toUpperCase()}`)
	].join('+');
}

type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>;

/** Whether an event is this shortcut, no more and no fewer keys held. */
export function matches(e: Pressed, shortcut: string, mac: boolean): boolean {
	const { key, mod, shift, alt } = parts(shortcut);
	if ((mac ? e.metaKey : e.ctrlKey) !== mod || (mac ? e.ctrlKey : e.metaKey)) return false;
	if (e.altKey !== alt) return false;
	const wanted = KEYS[key] ?? key;
	// a letter by its place too: on a Ukrainian keyboard Ctrl+Z types "я"
	const letter = /^[a-z]$/.test(wanted);
	if (e.shiftKey !== shift && (letter || shift || wanted.length > 1 || wanted === ' '))
		return false;
	if (e.key.toLowerCase() === wanted) return true;
	return letter && !/^[a-z]$/i.test(e.key) && e.code === `Key${wanted.toUpperCase()}`;
}

/** Whether keys go to a field, a menu or an open dialog: then the page leaves them alone. */
export function typesIn(target: EventTarget | null): boolean {
	const el = target as Element | null;
	if (typeof el?.closest !== 'function') return false;
	return !!el.closest(
		'input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"]), textarea, select, [contenteditable=""], [contenteditable="true"], [role="menu"], dialog[open]'
	);
}
