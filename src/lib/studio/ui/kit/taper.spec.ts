import { describe, expect, it } from 'vitest';
import { faderLevel, faderPosition, held, levelAfterKey, MARKS, SILENCE, TOP } from './taper';

describe('a fader', () => {
	it('gives back the level it was put at, everywhere', () => {
		for (let db = SILENCE; db <= TOP; db = Math.round((db + 0.1) * 10) / 10)
			expect(faderLevel(faderPosition(db))).toBe(db);
	});

	it('goes from silence at the bottom to +6 dB at the top, always upward', () => {
		expect([faderPosition(SILENCE), faderPosition(TOP)]).toEqual([0, 1]);
		expect([faderPosition(-90), faderPosition(20)]).toEqual([0, 1]);
		expect([faderLevel(-1), faderLevel(2)]).toEqual([SILENCE, TOP]);
		const places = [...MARKS].reverse().map(faderPosition);
		expect(places).toEqual([...places].sort((a, b) => a - b));
		expect(new Set(places).size).toBe(MARKS.length);
	});

	it('spends more travel on a decibel near 0 than near silence', () => {
		const travel = (db: number) => faderPosition(db + 1) - faderPosition(db);
		expect(travel(-3)).toBeGreaterThan(travel(-20));
		expect(travel(-20)).toBeGreaterThan(travel(-50));
	});

	it('holds on to its resting level when a drag comes close', () => {
		expect([held(0.3, 0), held(-0.4, 0), held(0.5, 0), held(-5.8, -6)]).toEqual([0, 0, 0.5, -6]);
	});

	it('moves by keys: a decibel, a tenth, six, to the ends and back to rest', () => {
		const after = (db: number, key: string, fine = false) => levelAfterKey(db, key, fine, 0);
		expect(after(0, 'ArrowUp')).toBe(1);
		expect(after(0, 'ArrowDown', true)).toBe(-0.1);
		expect(after(-0.1, 'ArrowUp', true)).toBe(0);
		expect(after(-30, 'ArrowDown')).toBe(-32);
		expect(after(-58, 'ArrowDown')).toBe(SILENCE);
		expect(after(5.5, 'ArrowUp')).toBe(TOP);
		expect(after(-3, 'PageDown')).toBe(-9);
		expect([after(-3, 'Home'), after(-3, 'End')]).toEqual([SILENCE, TOP]);
		expect(levelAfterKey(-3, 'Delete', false, -6)).toBe(-6);
		expect(after(-3, 'a')).toBeNull();
	});
});
