import { describe, expect, it } from 'vitest';
import { beatsPerBar, SECTION_KINDS, type Meter } from '../model';
import { isChordName } from './chords';
import { KEYS, keyOf } from './keys';
import {
	applyProgression,
	findProgressions,
	isProgression,
	MOODS,
	progressionChords,
	PROGRESSIONS,
	shareBar
} from './progressions';
import { totalBeats } from './spans';

const METERS: Meter[] = [
	{ beats: 4, unit: 4 },
	{ beats: 3, unit: 4 },
	{ beats: 6, unit: 8 },
	{ beats: 2, unit: 4 }
];
const four = METERS[0];
const byId = (id: string) => PROGRESSIONS.find((p) => p.id === id)!;
const text = (spans: { chord: string; beats: number }[]) =>
	spans.map((s) => s.chord + s.beats).join(' ');

describe('the library of progressions', () => {
	it('has one id, one name and one set of chords for each', () => {
		expect(PROGRESSIONS.length).toBeGreaterThanOrEqual(60);
		for (const of of [
			(p: (typeof PROGRESSIONS)[number]) => p.id,
			(p: (typeof PROGRESSIONS)[number]) => p.name,
			(p: (typeof PROGRESSIONS)[number]) => p.mode + JSON.stringify(p.bars)
		])
			expect(new Set(PROGRESSIONS.map(of)).size).toBe(PROGRESSIONS.length);
	});

	it('gives chords the model reads in every key', () => {
		for (const p of PROGRESSIONS)
			for (const k of KEYS)
				for (const chord of progressionChords(p, k).flat())
					expect(isChordName(chord), `${p.id} in ${k.name}: ${chord}`).toBe(true);
	});

	it('has something for every section and every mood, in both modes', () => {
		for (const mode of ['major', 'minor'] as const) {
			for (const kind of SECTION_KINDS)
				expect(findProgressions({ mode, kind }).length, `${mode} ${kind}`).toBeGreaterThan(0);
		}
		for (const mood of MOODS) expect(findProgressions({ mood }).length, mood).toBeGreaterThan(1);
	});

	it('finds by every wish at once', () => {
		const found = findProgressions({ mode: 'minor', kind: 'bridge', mood: 'hopeful' });
		expect(found.map((p) => p.id)).toContain('light-breaks-in');
		for (const p of found)
			expect([p.mode, p.kinds.includes('bridge'), p.moods.includes('hopeful')]).toEqual([
				'minor',
				true,
				true
			]);
	});
});

describe('laying a progression over a section', () => {
	it('repeats a chord a bar until the bars are full', () => {
		const p = byId('four-chords');
		expect(text(applyProgression(p, keyOf('G'), 4, four))).toBe('G4 D4 Em4 C4');
		expect(text(applyProgression(p, keyOf('G'), 6, four))).toBe('G4 D4 Em4 C4 G4 D4');
	});

	it('goes faster in a shorter section, and is cut where that would be a rush', () => {
		const p = byId('four-chords');
		expect(text(applyProgression(p, keyOf('C'), 2, four))).toBe('C2 G2 Am2 F2');
		expect(text(applyProgression(p, keyOf('C'), 1, four))).toBe('C1 G1 Am1 F1');
		expect(text(applyProgression(p, keyOf('C'), 1, METERS[3]))).toBe('C2');
		expect(text(applyProgression(byId('blues-12'), keyOf('E'), 5, four))).toBe(
			'E74 E74 E74 E74 A74'
		);
	});

	it('goes no faster than the beats one feels, which are two in 6/8', () => {
		const p = byId('four-chords');
		const six = METERS[2];
		expect(six).toEqual({ beats: 6, unit: 8 });
		expect(text(applyProgression(p, keyOf('C'), 2, six))).toBe('C1.5 G1.5 Am1.5 F1.5');
		expect(text(applyProgression(p, keyOf('C'), 1, six))).toBe('C3');
		expect(text(applyProgression(byId('the-canon'), keyOf('C'), 2, six))).toBe('C3 G3');
		const twelve = { beats: 12, unit: 8 } as const;
		expect(text(applyProgression(p, keyOf('C'), 1, twelve))).toBe('C1.5 G1.5 Am1.5 F1.5');
		// No progression ever goes into parts of a beat but by its own writing
		for (const own of PROGRESSIONS)
			for (const bars of [1, 2, 3, 4, 6, 8])
				for (const s of applyProgression(own, keyOf('C'), bars, six))
					expect(s.beats, `${own.id} ${bars}`).toBeGreaterThanOrEqual(1.5);
	});

	it('shares a bar in whole beats', () => {
		expect(shareBar(2, METERS[0])).toEqual([2, 2]);
		expect(shareBar(3, METERS[0])).toEqual([2, 1, 1]);
		expect(shareBar(2, METERS[1])).toEqual([2, 1]);
		expect(shareBar(2, METERS[2])).toEqual([1.5, 1.5]);
		expect(shareBar(1, METERS[2])).toEqual([3]);
	});

	it('plays one of the other mode in the relative key', () => {
		expect(text(applyProgression(byId('minor-four-chords'), keyOf('C'), 4, four))).toBe(
			'Am4 F4 C4 G4'
		);
	});

	it('fills every section exactly, none of its chords across a bar line', () => {
		for (const p of PROGRESSIONS)
			for (const meter of METERS)
				for (const bars of [1, 2, 3, 4, 7, 8, 16]) {
					const spans = applyProgression(p, keyOf('F#m'), bars, meter);
					const bar = beatsPerBar(meter);
					const where = `${p.id} ${bars} bars of ${meter.beats}/${meter.unit}`;
					expect(totalBeats(spans), where).toBeCloseTo(bars * bar, 9);
					let at = 0;
					for (const s of spans) {
						expect(Math.floor(at / bar + 1e-9), where).toBe(
							Math.floor((at + s.beats) / bar - 1e-9)
						);
						at += s.beats;
					}
					expect(isProgression(spans, p, keyOf('F#m'), bars, meter), where).toBe(true);
				}
	});

	it('knows it is no longer that progression once a chord is changed', () => {
		const p = byId('four-chords');
		const spans = applyProgression(p, keyOf('C'), 8, four);
		spans[5].chord = 'E7';
		expect(isProgression(spans, p, keyOf('C'), 8, four)).toBe(false);
	});
});
