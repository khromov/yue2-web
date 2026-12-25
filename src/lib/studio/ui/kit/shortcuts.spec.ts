import { describe, expect, it } from 'vitest';
import { ariaShortcut, matches, shortcutText } from './shortcuts';

const press = (key: string, held: string[] = [], code = '') => ({
	key,
	code,
	metaKey: held.includes('meta'),
	ctrlKey: held.includes('ctrl'),
	shiftKey: held.includes('shift'),
	altKey: held.includes('alt')
});

describe('shortcuts', () => {
	it('are written the way each system does', () => {
		expect(shortcutText('mod+shift+z', true)).toBe('⇧⌘Z');
		expect(shortcutText('mod+shift+z', false)).toBe('Ctrl+Shift+Z');
		expect([shortcutText('space', true), shortcutText('alt+arrowleft', false)]).toEqual([
			'Space',
			'Alt+←'
		]);
		expect(shortcutText('mod+plus', false)).toBe('Ctrl++');
		expect(ariaShortcut('mod+shift+z', true)).toBe('Meta+Shift+Z');
		expect(ariaShortcut('alt+arrowleft', false)).toBe('Alt+ArrowLeft');
	});

	it('match with Command on a Mac and Control elsewhere, and with nothing else held', () => {
		expect(matches(press('z', ['meta']), 'mod+z', true)).toBe(true);
		expect(matches(press('z', ['ctrl']), 'mod+z', true)).toBe(false);
		expect(matches(press('z', ['ctrl']), 'mod+z', false)).toBe(true);
		expect(matches(press('z', ['ctrl', 'meta']), 'mod+z', false)).toBe(false);
		expect(matches(press('Z', ['ctrl', 'shift']), 'mod+z', false)).toBe(false);
		expect(matches(press('Z', ['ctrl', 'shift']), 'mod+shift+z', false)).toBe(true);
		expect(matches(press('z'), 'z', false)).toBe(true);
		expect(matches(press('z', ['alt']), 'z', false)).toBe(false);
	});

	it('find a letter by its place on a keyboard of another alphabet, not of another layout', () => {
		expect(matches(press('я', ['ctrl'], 'KeyZ'), 'mod+z', false)).toBe(true);
		expect(matches(press('к'), 'r', false)).toBe(false);
		expect(matches(press('к', [], 'KeyR'), 'r', false)).toBe(true);
		// a German keyboard: the key where z is elsewhere writes y
		expect(matches(press('y', ['ctrl'], 'KeyZ'), 'mod+z', false)).toBe(false);
		expect(matches(press('z', ['ctrl'], 'KeyY'), 'mod+z', false)).toBe(true);
	});

	it('take a sign however the keyboard makes it', () => {
		// "+" needs Shift on some keyboards and not on others
		expect(matches(press('+', ['ctrl', 'shift']), 'mod+plus', false)).toBe(true);
		expect(matches(press('+', ['ctrl']), 'mod+plus', false)).toBe(true);
		expect(matches(press(' '), 'space', false)).toBe(true);
		expect(matches(press(' ', ['shift']), 'space', false)).toBe(false);
	});
});
