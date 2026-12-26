import { describe, expect, it } from 'vitest';
import { WINDOW_MARGIN, type RenderJob } from '../yue2/edit-types';
import { base64ToFloats, floatsToBase64, packRender, packWindow, unpackWindow } from './codec';

const ramp = (frames: number) =>
	Float32Array.from({ length: frames * 64 }, (_, i) => Math.fround(i / 3));

describe('latents as text', () => {
	it('come back to the bit, also from the middle of a buffer', () => {
		// more than one chunk of text
		const x = ramp(300);
		x[1] = -0;
		expect(base64ToFloats(floatsToBase64(x))).toEqual(x);
		const part = x.subarray(3, 70);
		expect(base64ToFloats(floatsToBase64(part))).toEqual(Float32Array.from(part));
		// the server's own words for the same bytes: little-endian, no header
		expect(floatsToBase64(Float32Array.of(1, -2))).toBe('AACAPwAAAMA=');
	});

	it('are refused when they are no whole numbers of 32 bits', () => {
		expect(base64ToFloats('AAAA')).toBeNull();
		expect(base64ToFloats('not base64!')).toBeNull();
	});
});

describe('a render’s window', () => {
	it('sends the margins alone and lays them out again', () => {
		const known = ramp(15);
		const wire = packWindow({ from: 4, to: 10, margin: 5, known }, 15);
		// 4 frames before (the song begins there), 5 after
		expect(base64ToFloats(wire.known!)).toHaveLength(9 * 64);
		const back = unpackWindow(wire, 15)!;
		expect(back).toMatchObject({ from: 4, to: 10, margin: 5 });
		expect(back.known).toHaveLength(15 * 64);
		expect(back.known!.subarray(0, 4 * 64)).toEqual(known.subarray(0, 4 * 64));
		expect(back.known!.subarray(10 * 64)).toEqual(known.subarray(10 * 64, 15 * 64));
		expect(back.known!.subarray(4 * 64, 10 * 64).every((x) => x === 0)).toBe(true);
	});

	it('says the margin the pipeline would take, and nothing it doesn’t have', () => {
		expect(packWindow({ from: 0, to: 5 }, 900)).toEqual({ from: 0, to: 5, margin: WINDOW_MARGIN });
		// a window over the whole song has nothing around it
		expect(packWindow({ from: 0, to: 5, known: ramp(5) }, 5)).not.toHaveProperty('known');
	});

	it('refuses latents of another stretch on both sides', () => {
		expect(() => packWindow({ from: 4, to: 10, margin: 5, known: ramp(14) }, 15)).toThrow(
			'hold 14 frames'
		);
		const wire = packWindow({ from: 4, to: 10, margin: 5, known: ramp(15) }, 15);
		expect(unpackWindow(wire, 14)).toBeNull();
		expect(unpackWindow({ ...wire, known: '' }, 15)).toBeNull();
	});

	it('a whole song has none', () => {
		const job = { tokens: [1, 2] } as RenderJob;
		expect(packRender(job)).toEqual({ kind: 'render', tokens: [1, 2] });
	});
});
