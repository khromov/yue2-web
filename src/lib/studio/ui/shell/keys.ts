// The keys that work everywhere in the studio, and when they don't: they never take a key from a
// field, or an arrow from a control that moves by arrows. Tabs have keys of their own; what they
// have dealt with (preventDefault) isn't looked at here.

import { matches, typesIn } from '../kit/shortcuts';

export const COMMANDS = {
	play: ['space'],
	start: ['home'],
	loop: ['l'],
	metronome: ['k'],
	voice: ['v'],
	'bar-back': ['arrowleft'],
	'bar-on': ['arrowright'],
	'section-back': ['shift+arrowleft'],
	'section-on': ['shift+arrowright'],
	undo: ['mod+z'],
	redo: ['mod+shift+z', 'mod+y'],
	save: ['mod+s'],
	none: ['escape'],
	help: ['?'],
	'tab-1': ['1'],
	'tab-2': ['2'],
	'tab-3': ['3'],
	'tab-4': ['4'],
	'tab-5': ['5']
} as const satisfies Record<string, readonly string[]>;
export type Command = keyof typeof COMMANDS;

/** What moves by arrows itself. A tab's own widget says so with data-own-keys. */
const MOVES =
	'input, [role="slider"], [role="radiogroup"], [role="tablist"], [role="listbox"], [role="grid"], [role="toolbar"], [data-own-keys]';
const ARROWS: readonly Command[] = ['bar-back', 'bar-on', 'section-back', 'section-on', 'start'];

/** What is pressed by the space bar itself. */
const PRESSED =
	'button, a[href], summary, [role="button"], [role="option"], [role="slider"], input[type="checkbox"], input[type="radio"]';

const within = (target: EventTarget | null, selector: string): boolean =>
	typeof (target as Element | null)?.closest === 'function' &&
	!!(target as Element).closest(selector);

/**
 * What a key press asks for; null: nothing, or it belongs to what has the focus. `clicked`: the
 * focus is where it is because of a click. Then the space bar plays: a person who pressed a key with
 * the pointer means the song by it, and one who went there with Tab means the key.
 */
export function commandOf(e: KeyboardEvent, mac: boolean, clicked: boolean): Command | null {
	if (e.defaultPrevented || e.isComposing) return null;
	const command = (Object.keys(COMMANDS) as Command[]).find((c) =>
		COMMANDS[c].some((keys) => matches(e, keys, mac))
	);
	if (!command) return null;
	// saving is asked for from anywhere, and the browser would save the page
	if (command === 'save') return command;
	if (typesIn(e.target)) return null;
	if (ARROWS.includes(command) && within(e.target, MOVES)) return null;
	if (command === 'play' && !clicked && within(e.target, PRESSED)) return null;
	return command;
}

/** Holding it down does it again. */
export const repeats = (c: Command): boolean =>
	c === 'undo' || c === 'redo' || (ARROWS.includes(c) && c !== 'start');
