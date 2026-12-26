import { describe, expect, it } from 'vitest';
import { indexAfterKey, indexTyped } from './roving';

describe('arrow keys', () => {
	it('go round, both ways, and to the ends', () => {
		expect(indexAfterKey('ArrowRight', 2, 3)).toBe(0);
		expect(indexAfterKey('ArrowUp', 0, 3)).toBe(2);
		expect(indexAfterKey('Home', 2, 3)).toBe(0);
		expect(indexAfterKey('End', 0, 3)).toBe(2);
		expect(indexAfterKey('Enter', 0, 3)).toBeNull();
	});

	it('pass over what can’t be chosen', () => {
		const off = (i: number) => i === 0 || i === 2;
		expect(indexAfterKey('ArrowDown', 1, 4, off)).toBe(3);
		expect(indexAfterKey('ArrowDown', 3, 4, off)).toBe(1);
		expect(indexAfterKey('Home', 3, 4, off)).toBe(1);
		expect(indexAfterKey('ArrowDown', 0, 2, () => true)).toBeNull();
		expect(indexAfterKey('ArrowDown', -1, 0)).toBeNull();
	});

	it('start from nothing chosen', () => {
		expect(indexAfterKey('ArrowDown', -1, 3)).toBe(0);
	});
});

describe('typing in a menu', () => {
	const items = ['Copy', 'Cut', 'Delete', 'Çedilla'];
	it('goes to what begins with the letters', () => {
		expect(indexTyped('d', 0, items)).toBe(2);
		expect(indexTyped('cu', 0, items)).toBe(1);
		expect(indexTyped('x', 0, items)).toBeNull();
	});
	it('goes on to the next with the same letter', () => {
		expect(indexTyped('c', 0, items)).toBe(1);
		expect(indexTyped('c', 1, items)).toBe(0);
		expect(indexTyped('c', -1, items)).toBe(0);
	});
});
