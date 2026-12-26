import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import type { HeardNote } from './notes';
import {
	joinNotes,
	oneVoice,
	placeNote,
	placeOctave,
	quantise,
	snapPitch,
	transpose,
	writtenRange
} from './quantise';
import { noise } from './test-sounds';

/** Heard at 120 a minute from second 1 on, so that a beat is half a second; times in beats. */
const heard = (...notes: [from: number, to: number, pitch?: number, cents?: number][]) =>
	notes.map(([from, to, pitch = 60, cents = 0]): HeardNote => ({
		start: 1 + from / 2,
		end: 1 + to / 2,
		pitch,
		cents,
		velocity: 0.7,
		confidence: 1
	}));
const GRID = { tempo: 120, start: 1 };
const times = (notes: readonly Note[]) =>
	notes.map((n) => [+n.start.toFixed(3), +(n.start + n.length).toFixed(3)]);
const note = (start: number, length: number, pitch = 60): Note => ({
	start,
	length,
	pitch,
	velocity: 0.8
});

describe('quantise', () => {
	it('puts notes on eighths, tied where they were sung tied, apart where not', () => {
		const line = heard([0.06, 0.95], [1.08, 1.45], [1.46, 2.9], [3.93, 5.1]);
		expect(times(quantise(line, GRID))).toEqual([
			[0, 1],
			[1, 1.5],
			[1.5, 3],
			[4, 5]
		]);
	});

	it('never puts two notes on one place, or one over the other', () => {
		// Both nearest to 1: one gives way
		const line = heard([0.8, 0.95], [1.1, 1.6], [1.62, 2]);
		const notes = quantise(line, GRID);
		expect(times(notes)).toEqual([
			[0.5, 1],
			[1, 1.5],
			[1.5, 2]
		]);
	});

	it('uses sixteenths and triplets only when told to', () => {
		const fast = heard([0, 0.24], [0.26, 0.49], [0.5, 0.74], [0.76, 1]);
		expect(times(quantise(fast, { ...GRID, sixteenths: true }))).toEqual([
			[0, 0.25],
			[0.25, 0.5],
			[0.5, 0.75],
			[0.75, 1]
		]);
		for (const n of quantise(fast, GRID)) expect(n.start % 0.5).toBe(0);
		const three = heard([0, 0.33], [0.34, 0.65], [0.66, 1], [1, 2]);
		const starts = quantise(three, { ...GRID, triplets: true }).map((n) => n.start);
		expect(starts).toEqual([0, expect.closeTo(1 / 3), expect.closeTo(2 / 3), 1]);
	});

	it('ends a triplet on a third or on the beat, whatever comes after it', () => {
		const three = heard([0, 0.33], [0.34, 0.65], [0.67, 0.99]);
		const third = [
			[0, 0.333],
			[0.333, 0.667],
			[0.667, 1]
		];
		expect(times(quantise(three, { ...GRID, triplets: true }))).toEqual(third);
		// Two thirds and a rest
		expect(times(quantise(three.slice(0, 2), { ...GRID, triplets: true }))).toEqual(
			third.slice(0, 2)
		);
	});

	it('starts and ends every note on the grid that was asked for', () => {
		const random = noise(5);
		const onSteps = (beat: number, steps: number) =>
			Math.abs(beat * steps - Math.round(beat * steps)) < 1e-6;
		for (let round = 0; round < 400; round++) {
			const line: [number, number][] = [];
			for (let at = random(); line.length < 8; at += Math.max(0, random())) {
				const from = at;
				at += 0.7 + 0.6 * random();
				line.push([from, at]);
			}
			const [sixteenths, triplets] = [round % 2 === 1, round % 4 > 1];
			const steps = [2, ...(sixteenths ? [4] : []), ...(triplets ? [3] : [])];
			const notes = quantise(heard(...line), { ...GRID, sixteenths, triplets });
			expect(notes.length).toBeGreaterThan(0);
			const places = notes.flatMap((n) => [n.start, n.start + n.length]);
			expect(places.filter((beat) => !steps.some((s) => onSteps(beat, s)))).toEqual([]);
		}
	});

	it('does not take a loosely sung eighth for a sixteenth', () => {
		const line = heard([0.13, 0.5], [0.63, 1], [1.13, 1.5], [1.6, 2]);
		const starts = quantise(line, { ...GRID, sixteenths: true }).map((n) => n.start);
		expect(starts).toEqual([0, 0.5, 1, 1.5]);
	});

	it('goes part of the way at part of the strength', () => {
		const line = heard([0.1, 0.9], [1.2, 2.1]);
		expect(times(quantise(line, { ...GRID, strength: 0.5 }))).toEqual([
			[0.05, 0.95],
			[1.1, 2.05]
		]);
		expect(times(quantise(line, { ...GRID, strength: 0 }))).toEqual([
			[0.1, 0.9],
			[1.2, 2.1]
		]);
	});

	it('starts nothing before beat 0, and drops what ended before it', () => {
		expect(times(quantise(heard([-2, -1], [-0.1, 0.9]), GRID))).toEqual([[0, 1]]);
	});

	it('keeps strays out of the key when given one, the chord’s own notes in', () => {
		const line = heard([0, 1, 69], [1, 2, 70, 20], [2, 3, 68], [3, 4, 61, -30]);
		const pitches = (o: object) => quantise(line, { ...GRID, ...o }).map((n) => n.pitch);
		expect(pitches({})).toEqual([69, 70, 68, 61]);
		// G# is A minor's raised seventh
		expect(pitches({ key: 'Am' })).toEqual([69, 71, 68, 60]);
		const chords = [{ chord: 'A', beats: 4 }];
		expect(pitches({ key: 'Am', chords })).toEqual([69, 71, 68, 61]);
	});

	it('is right for hundreds of notes', () => {
		const line = heard(
			...Array.from({ length: 600 }, (_, i): [number, number] => {
				const loose = 0.12 * Math.sin(i * 2.4);
				return [i * 0.5 + loose, i * 0.5 + 0.4 + loose];
			})
		);
		expect(quantise(line, GRID).map((n) => n.start)).toEqual(line.map((_, i) => i * 0.5));
	});
});

describe('snapPitch', () => {
	it('goes where the singer leaned, else to the chord', () => {
		expect(snapPitch(66, 30, 'C')).toBe(67);
		expect(snapPitch(66, -30, 'C')).toBe(65);
		expect(snapPitch(66, 0, 'C', [7, 11, 2])).toBe(67);
		expect(snapPitch(66, 0, 'C', [5, 9, 0])).toBe(65);
		expect(snapPitch(65, 40, 'C')).toBe(65);
		expect(snapPitch(68, 0, 'C')).not.toBe(68);
	});
});

describe('placeOctave', () => {
	it('moves a whole line into its range', () => {
		const low = [note(0, 1, 45), note(1, 1, 52), note(2, 2, 48)];
		const placed = placeOctave(low, writtenRange('vocals')!);
		expect(placed.octaves).toBe(2);
		expect(placed.notes.map((n) => n.pitch)).toEqual([69, 76, 72]);
		const bass = placeOctave(placed.notes, writtenRange('bass')!);
		expect(bass.notes.every((n) => n.pitch >= 40 && n.pitch <= 63)).toBe(true);
	});

	it('leaves one alone that fits, and knows who has no range', () => {
		const line = [note(0, 1, 67), note(1, 1, 72)];
		expect(placeOctave(line, writtenRange('vocals')!)).toEqual({ notes: line, octaves: 0 });
		expect(placeOctave([], [40, 63])).toEqual({ notes: [], octaves: 0 });
		expect(writtenRange('drums')).toBeNull();
	});
});

describe('by hand', () => {
	const line = [note(0, 1, 60), note(1, 1, 62), note(2, 2, 64)];

	it('puts a note among others, which make room', () => {
		expect(times(placeNote([note(0, 4)], note(1, 1, 62)).notes)).toEqual([
			[0, 1],
			[1, 2]
		]);
		expect(times(placeNote(line, note(0.5, 2, 65)).notes)).toEqual([
			[0, 0.5],
			[0.5, 2.5],
			[2.5, 4]
		]);
	});

	it('joins with the pitch that is heard longest, and fills the rests between', () => {
		const joined = joinNotes([note(0, 0.5, 61), note(1, 1, 60), note(2, 0.5, 61)], 0, 2);
		expect(joined).toEqual({ notes: [{ ...note(0, 2.5, 61) }], index: 0 });
		expect(joinNotes(line, 2, 1).notes).toHaveLength(2);
	});

	it('transposes all or some, within what MIDI has', () => {
		expect(transpose(line, 5).map((n) => n.pitch)).toEqual([65, 67, 69]);
		expect(transpose(line, -12, [1]).map((n) => n.pitch)).toEqual([60, 50, 64]);
		expect(transpose([note(0, 1, 120)], 12)[0].pitch).toBe(127);
	});

	it('leaves the notes it was given as they were', () => {
		const before = structuredClone(line);
		placeNote(line, note(0.5, 2, 65));
		joinNotes(line, 0, 2);
		oneVoice([note(0, 3), ...line]);
		expect(line).toEqual(before);
	});
});
