import { expect, it, vi } from 'vitest';
import { renderNotes } from './instruments';
import type * as Voices from './voices';

/** Stretches of notes that were computed. */
let made = 0;
vi.mock('./voices', async (original) => {
	const voices = await original<typeof Voices>();
	const pad: typeof voices.pad = (...of) => {
		const voice = voices.pad(...of);
		return (out) => {
			made++;
			voice(out);
		};
	};
	return { ...voices, pad };
});

it('goes on with a chord held for a minute, and does not begin it again every second', () => {
	const RATE = 48000;
	const notes = [48, 52, 55, 59, 62].map((pitch) => ({
		at: 0,
		frames: 60 * RATE,
		pitch,
		velocity: 0.8
	}));
	const second = (s: number) => renderNotes('pad', notes, s * RATE, RATE);
	const first = second(0);
	for (let s = 1; s < 50; s++) {
		made = 0;
		second(s);
		expect(made, `second ${s}`).toBe(5 * 4);
	}
	// its start is forgotten by now, and is made again as it was
	made = 0;
	expect(second(0)).toEqual(first);
	expect(made).toBeGreaterThan(0);
	made = 0;
	second(1);
	expect(made).toBe(5 * 4);
});
