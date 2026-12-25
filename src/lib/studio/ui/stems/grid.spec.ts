import { describe, expect, it } from 'vitest';
import { gridOf, movedTo, snapped, trimmedTo } from './grid';

const FOUR = { beats: 4, unit: 4 } as const;
const SIX = { beats: 6, unit: 8 } as const;
const keys = (over = {}) => ({ shiftKey: false, metaKey: false, ctrlKey: false, ...over });

describe('the keys held', () => {
	it('bars alone, beats with Shift, anywhere with Ctrl or ⌘', () => {
		expect(gridOf(keys())).toBe('bar');
		expect(gridOf(keys({ shiftKey: true }))).toBe('beat');
		expect(gridOf(keys({ ctrlKey: true, shiftKey: true }))).toBe('free');
		expect(gridOf(keys({ metaKey: true }))).toBe('free');
	});
});

describe('moving a clip', () => {
	it('goes by whole bars, so a pick-up stays one', () => {
		expect(movedTo(8, 5, 'bar', FOUR)).toBe(12);
		expect(movedTo(7.5, 5, 'bar', FOUR)).toBe(11.5);
		expect(movedTo(7.5, 1.9, 'bar', FOUR)).toBe(7.5);
	});

	it('goes by beats, or freely', () => {
		expect(movedTo(8, 1.4, 'beat', FOUR)).toBe(9);
		expect(movedTo(8, 0.7, 'beat', SIX)).toBe(8.5);
		expect(movedTo(8, 1.4, 'free', FOUR)).toBe(9.4);
	});

	it('stops at the start of the song', () => {
		expect(movedTo(8, -100, 'bar', FOUR)).toBe(0);
		expect(movedTo(5.5, -4, 'bar', FOUR)).toBe(1.5);
		expect(movedTo(5.5, -8, 'bar', FOUR)).toBe(0);
		expect(movedTo(1, -3, 'free', FOUR)).toBe(0);
	});
});

describe('trimming a clip', () => {
	const clip = { from: 8, to: 24 };

	it('takes an end to the nearest line', () => {
		expect(trimmedTo(clip, 'from', 13.1, 'bar', FOUR)).toEqual({ from: 12, to: 24 });
		expect(trimmedTo(clip, 'to', 18.4, 'beat', FOUR)).toEqual({ from: 8, to: 18 });
		expect(trimmedTo(clip, 'to', 18.4, 'free', FOUR)).toEqual({ from: 8, to: 18.4 });
	});

	it('never takes one end past the other', () => {
		expect(trimmedTo(clip, 'from', 60, 'bar', FOUR)).toEqual({ from: 20, to: 24 });
		expect(trimmedTo(clip, 'to', 0, 'bar', FOUR)).toEqual({ from: 8, to: 12 });
		expect(trimmedTo(clip, 'to', 0, 'free', FOUR)).toEqual({ from: 8, to: 8.25 });
	});

	it('keeps a clip shorter than a bar when there is no line in it', () => {
		const short = { from: 9, to: 10 };
		expect(trimmedTo(short, 'from', 30, 'bar', FOUR)).toEqual({ from: 9, to: 10 });
		expect(trimmedTo(short, 'to', 0, 'bar', FOUR)).toEqual({ from: 9, to: 10 });
		expect(trimmedTo(short, 'to', 13, 'bar', FOUR)).toEqual({ from: 9, to: 12 });
	});

	it('does not go before the song', () => {
		expect(trimmedTo(clip, 'from', -7, 'free', FOUR)).toEqual({ from: 0, to: 24 });
		expect(snapped(-3, 'bar', FOUR)).toBe(0);
	});
});
