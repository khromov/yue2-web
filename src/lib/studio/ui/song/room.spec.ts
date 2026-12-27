import { expect, it } from 'vitest';
import type { Section } from '../../model';
import { bytesFor, roomLeft } from './room';

// 8 bars of 4/4 at 120 are 16 seconds
const section = { bars: 8 } as Section;
const p = { tempo: 120, meter: { beats: 4, unit: 4 as const }, sections: [section, section] };
const SECOND = 48000 * 2 * 3;

it('counts a sound for each take and each of its stems', () => {
	expect(bytesFor(p, { what: 'first' }, 2, 6)).toBe(2 * 7 * 32 * SECOND);
	expect(bytesFor(p, { what: 'again', run: null }, 1, 0)).toBe(32 * SECOND);
	const run = { first: 1, last: 1 };
	// the song as a whole, and stems of what is new in it
	expect(bytesFor(p, { what: 'again', run }, 1, 6)).toBe((32 + 6 * 16) * SECOND);
	expect(bytesFor(p, { what: 'changed', runs: [run], sections: 1 }, 1, 6)).toBe(
		(32 + 6 * 16) * SECOND
	);
});

it('knows what is left only where the browser says it', () => {
	expect(roomLeft({ usage: 3, quota: 10 })).toBe(7);
	expect(roomLeft({ usage: 12, quota: 10 })).toBe(0);
	expect(roomLeft({ usage: null, quota: 10 })).toBeNull();
	expect(roomLeft({ usage: 0, quota: 0 })).toBeNull();
});
