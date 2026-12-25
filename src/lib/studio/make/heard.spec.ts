import { expect, it } from 'vitest';
import { emptyTrack } from '../analysis/pitch';
import type { Note } from '../model';
import { heardShare, isLine } from './heard';

const FIT = { offset: 0, rate: 1, confidence: 1 };
const line: Note[] = [60, 64, 67, 60].map((pitch, i) => ({
	start: i * 2,
	length: 2,
	pitch,
	velocity: 1
}));

/** 120 BPM: a note is a second. 100 frames each. */
function track(pitches: readonly (number | null)[], offset = 0) {
	const out = emptyTrack(600, 100);
	pitches.forEach((p, i) => {
		if (p === null) return;
		const at = Math.round(100 * (offset + i));
		out.pitch.fill(p, at, at + 100);
		out.confidence.fill(0.9, at, at + 100);
	});
	return out;
}

it('is the part of the line that is heard, in whatever octave', () => {
	const share = (pitches: (number | null)[], offset = 0) =>
		heardShare(track(pitches, offset), line, { ...FIT, offset }, 120);
	expect(share([60, 64, 67, 60])).toBeCloseTo(1, 1);
	// a voice an octave lower, a little flat
	expect(share([47.6, 51.6, 54.6, 47.6], 0.3)).toBeCloseTo(1, 1);
	expect(share([60, 65, 67, null])).toBeCloseTo(0.5, 1);
	expect(share([61, 65, 68, 61])).toBe(0);
	expect(share([null, null, null, null])).toBe(0);
});

it('is looked for where the fit has it', () => {
	const late = track([60, 64, 67, 60], 1);
	expect(heardShare(late, line, FIT, 120)).toBeLessThan(0.1);
	expect(heardShare(late, line, { ...FIT, offset: 1 }, 120)).toBeCloseTo(1, 1);
	// what the sound is too short for is not heard
	expect(heardShare(late, line, { ...FIT, offset: 4 }, 120)).toBeLessThan(0.55);
});

it('counts long notes for more, and says nothing where there is no line', () => {
	const notes = [line[0], { ...line[1], length: 0.5 }];
	expect(heardShare(track([60, 65]), notes, FIT, 120)).toBeCloseTo(0.8, 1);
	expect(heardShare(track([60]), [], FIT, 120)).toBeNull();
});

it('tells the takes that sang the words from those that didn’t', () => {
	// measured: two that did, and the two that didn't
	expect(isLine(0.94)).toBe(1);
	expect(isLine(0.49)).toBeGreaterThan(0.6);
	for (const none of [0.28, 0.3]) expect(isLine(none)).toBeLessThan(0.01);
});
