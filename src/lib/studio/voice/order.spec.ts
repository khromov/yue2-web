import { describe, expect, it } from 'vitest';
import { inOrder, SoundShelf, withinBounds } from './order';
import type { LineSound } from './types';

const lines = [0, 4, 8, 12, 16].map((from) => ({ from, to: from + 4 }));
const froms = (l: { from: number }[]) => l.map((x) => x.from);

describe('inOrder', () => {
	it('begins with what plays next, and comes round to the start', () => {
		expect(froms(inOrder(lines, 0, null))).toEqual([0, 4, 8, 12, 16]);
		expect(froms(inOrder(lines, 9, null))).toEqual([8, 12, 16, 0, 4]);
		// as good as over
		expect(froms(inOrder(lines, 11.8, null))).toEqual([12, 16, 0, 4, 8]);
	});
	it('stays in the loop first', () => {
		expect(froms(inOrder(lines, 9, { from: 4, to: 12 }))).toEqual([8, 4, 12, 16, 0]);
		// it hasn't come to the loop yet
		expect(froms(inOrder(lines, 0, { from: 4, to: 12 }))).toEqual([4, 8, 0, 12, 16]);
	});
});

it('takes as many as there is room for, from the first on', () => {
	const sized = [10, 20, 30, 5].map((bytes) => ({ bytes }));
	expect(withinBounds(sized, 60)).toHaveLength(3);
	expect(withinBounds(sized, 59)).toHaveLength(2);
	expect(withinBounds(sized, 9)).toEqual([]);
	expect(withinBounds(sized, 65)).toHaveLength(4);
});

describe('SoundShelf', () => {
	const sound = (frames: number, value = 16384): LineSound => ({
		audio: new Int16Array(frames).fill(value),
		at: 0,
		words: [0]
	});
	const none = new Set<string>();
	const source = { read: () => [Float32Array.of(9)] };

	it('gives the player its sounds, and leaves the project’s to the project', () => {
		const shelf = new SoundShelf();
		shelf.put('a', sound(10), none);
		const both = shelf.beside(source);
		const { id } = shelf.get('a')!;
		const [part] = both.read(id, 4, 100, 1) as Float32Array[];
		expect(part).toHaveLength(6);
		expect(part[0]).toBeCloseTo(0.5, 3);
		expect(both.read('song', 0, 1, 1)).toEqual([Float32Array.of(9)]);
	});

	it('is bounded: the oldest go, but none of those that are wanted', () => {
		const shelf = new SoundShelf(100);
		for (const key of ['a', 'b', 'c', 'd', 'e']) shelf.put(key, sound(10), new Set(['a']));
		expect(shelf.bytes).toBe(100);
		shelf.get('b');
		const { id } = shelf.get('c')!;
		shelf.put('f', sound(10), new Set(['a']));
		// d was the one nobody had asked for the longest
		expect(['a', 'b', 'c', 'd', 'e', 'f'].filter((k) => shelf.get(k))).toEqual([...'abcef']);
		for (const key of ['g', 'h', 'i', 'j']) shelf.put(key, sound(10), none);
		expect(shelf.bytes).toBe(100);
		// what went is silence for whoever still plays it
		expect(shelf.beside(source).read(id, 0, 5, 1)).toEqual([new Float32Array(0)]);
	});

	it('remembers that there was nothing to say, and takes a sound’s place', () => {
		const shelf = new SoundShelf();
		shelf.put('a', null, none);
		expect(shelf.get('a')).toMatchObject({ sound: null });
		shelf.put('a', sound(10), none);
		shelf.put('a', sound(20), none);
		expect(shelf.bytes).toBe(40);
		shelf.clear();
		expect([shelf.bytes, shelf.get('a')]).toEqual([0, undefined]);
	});
});
