import { describe, expect, it } from 'vitest';
import { commandOf, repeats } from './keys';

/** An element that is found by the selectors that name one of `is`. */
const on = (...is: string[]) =>
	({
		closest: (selector: string) =>
			selector.split(', ').some((s) => is.some((x) => s === x || s.startsWith(`${x}:`)))
	}) as unknown as EventTarget;

const press = (key: string, more: Partial<KeyboardEvent> = {}) =>
	({
		key,
		code: '',
		metaKey: false,
		ctrlKey: false,
		shiftKey: false,
		altKey: false,
		defaultPrevented: false,
		isComposing: false,
		target: null,
		...more
	}) as KeyboardEvent;

const command = (e: KeyboardEvent, { mac = false, clicked = false } = {}) =>
	commandOf(e, mac, clicked);

describe('commandOf', () => {
	it('knows the keys', () => {
		expect(command(press(' '))).toBe('play');
		expect(command(press('l'))).toBe('loop');
		expect(command(press('?', { shiftKey: true }))).toBe('help');
		expect(command(press('3'))).toBe('tab-3');
		expect(command(press('ArrowRight'))).toBe('bar-on');
		expect(command(press('ArrowRight', { shiftKey: true }))).toBe('section-on');
		expect(command(press('z', { metaKey: true }), { mac: true })).toBe('undo');
		expect(command(press('Z', { metaKey: true, shiftKey: true }), { mac: true })).toBe('redo');
		expect(command(press('y', { ctrlKey: true }))).toBe('redo');
		expect(command(press('x'))).toBeNull();
	});

	it('knows the letters by their place on a Ukrainian keyboard', () => {
		expect(command(press('д', { code: 'KeyL' }))).toBe('loop');
		expect(command(press('я', { code: 'KeyZ', ctrlKey: true }))).toBe('undo');
	});

	it('takes nothing from a field but saving', () => {
		const target = on('textarea');
		for (const key of [' ', 'l', '1', '?', 'ArrowLeft', 'Home', 'Escape'])
			expect(command(press(key, { target }))).toBeNull();
		expect(command(press('z', { ctrlKey: true, target }))).toBeNull();
		expect(command(press('s', { ctrlKey: true, target }))).toBe('save');
	});

	it('leaves what was dealt with, and what is still being composed', () => {
		expect(command(press('l', { defaultPrevented: true }))).toBeNull();
		expect(command(press('l', { isComposing: true }))).toBeNull();
	});

	it('leaves the arrows to what moves by them, and nothing else', () => {
		const target = on('[role="slider"]');
		expect(command(press('ArrowLeft', { target }))).toBeNull();
		expect(command(press('Home', { target }))).toBeNull();
		expect(command(press('l', { target }))).toBe('loop');
		expect(command(press('ArrowLeft', { target: on('button') }))).toBe('bar-back');
	});

	it('presses a key with the space bar only for those who came there by keyboard', () => {
		const target = on('button');
		expect(command(press(' ', { target }))).toBeNull();
		expect(command(press(' ', { target }), { clicked: true })).toBe('play');
	});
});

it('repeats what goes step by step, and nothing that switches', () => {
	expect(repeats('bar-on') && repeats('undo')).toBe(true);
	expect(repeats('play') || repeats('loop') || repeats('start')).toBe(false);
});
