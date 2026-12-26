import { describe, expect, it } from 'vitest';
import {
	INSTRUMENT_IDS,
	instrumentId,
	instrumentTail,
	renderNotes,
	velocityGain
} from './instruments';
import type { PlannedNote } from './plan';
import { largestStep } from './test-project';
import { frequencyOf } from './voices';

const RATE = 48000;
const note = (pitch: number, at = 0, frames = RATE, velocity = 0.8): PlannedNote => ({
	at,
	frames,
	pitch,
	velocity
});
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const TUNED = INSTRUMENT_IDS.filter((i) => i !== 'drums');

/** How far a tone is off its pitch in cents: where it is most like itself some periods later. */
function centsOff(x: Float32Array, hz: number): number {
	const periods = Math.max(1, Math.floor(hz / 40));
	const lag = (RATE / hz) * periods;
	const from = 7200;
	const alike = (l: number) => {
		let dot = 0;
		let a = 0;
		let b = 0;
		for (let i = from; i < from + 12_000; i++) {
			dot += x[i] * x[i + l];
			a += x[i] ** 2;
			b += x[i + l] ** 2;
		}
		return dot / Math.sqrt(a * b);
	};
	let best = 0;
	let at = 0;
	for (let l = Math.floor(lag * 0.98); l <= Math.ceil(lag * 1.02); l++)
		if (alike(l) > best) [best, at] = [alike(l), l];
	const [a, b, c] = [alike(at - 1), best, alike(at + 1)];
	return 1200 * Math.log2((RATE * periods) / (at + (a - c) / (2 * (a - 2 * b + c))) / hz);
}

describe('instruments', () => {
	it.each(TUNED)('%s plays in tune, at a level that leaves room for a chord', (id) => {
		for (const pitch of id === 'bass' ? [31, 45] : [48, 60, 76]) {
			const [x] = renderNotes(id, [note(pitch)], 0, RATE);
			expect(Math.abs(centsOff(x, frequencyOf(pitch)))).toBeLessThan(5);
			expect(peak(x)).toBeGreaterThan(0.08);
			expect(peak(x)).toBeLessThan(0.4);
		}
	});

	it.each(INSTRUMENT_IDS)('%s starts and ends without a click, and is silent after', (id) => {
		const pitch = id === 'drums' ? 38 : 55;
		const tail = instrumentTail(id);
		const frames = 0.4 * RATE;
		for (const ch of renderNotes(id, [note(pitch, 100, frames)], 0, 100 + frames + tail + 500)) {
			expect(peak(ch.slice(0, 101))).toBe(0);
			expect(Math.abs(ch[101] - ch[100])).toBeLessThan(0.03);
			expect(peak(ch.slice(100 + frames + tail))).toBe(0);
			expect(peak(ch.slice(100 + frames + tail - 200))).toBeLessThan(0.002);
			expect(ch.every(Number.isFinite)).toBe(true);
		}
	});

	it.each(INSTRUMENT_IDS)('%s is the same in pieces as in one', (id) => {
		const drums = [note(46, 0), note(42, 9000), note(36, 20_000)];
		const notes = id === 'drums' ? drums : [note(50, 0, 30_000), note(57, 7000, 50_000, 0.5)];
		const whole = renderNotes(id, notes, 0, 90_000);
		for (const [from, frames] of [
			[60_000, 30_000],
			[11_111, 24_001],
			[0, 5]
		])
			// prettier-ignore
			renderNotes(id, notes, from, frames).forEach((ch, c) =>
				expect(ch).toEqual(whole[c].slice(from, from + frames))
			);
	});

	it('closes an open hi-hat with the closed one', () => {
		const level = (notes: PlannedNote[]) => {
			const [x] = renderNotes('drums', notes, 9000, 4000);
			return Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
		};
		const open = level([note(46)]);
		expect(level([note(46), note(42, 4800, 100, 0.01)])).toBeLessThan(open / 5);
	});

	it('plays harder notes louder, and an unknown instrument as a piano', () => {
		const at = (velocity: number) =>
			peak(renderNotes('lead', [note(60, 0, RATE, velocity)], 0, RATE)[0]);
		expect(at(0.3)).toBeLessThan(at(0.6));
		expect(at(0.6)).toBeLessThan(at(1));
		expect(velocityGain(0)).toBe(0);
		expect(instrumentId('theremin')).toBe('piano');
	});

	it('makes no more than an hour at once', () => {
		expect(() => renderNotes('piano', [], 0, 3601 * RATE)).toThrow('longer than an hour');
	});

	it('lets a repeated note ring into the next without a click', () => {
		const notes = [0, 1, 2, 3].map((i) => note(60, i * 6000, 6000));
		const [x] = renderNotes('pad', notes, 0, 40_000);
		expect(largestStep(x)).toBeLessThan(0.05);
	});
});
