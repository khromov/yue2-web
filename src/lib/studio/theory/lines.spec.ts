import { describe, expect, it } from 'vitest';
import { beatsPerBar, STEM_KINDS, type Meter, type Note } from '../model';
import { bassClass, chordClasses, parseChord } from './chords';
import { keyOf, scaleClasses } from './keys';
import {
	DENSITIES,
	GM_DRUMS,
	LINE_KINDS,
	LINE_RANGES,
	lineFor,
	pulsesOf,
	writeDrums,
	writeLine
} from './lines';
import { applyProgression, PROGRESSIONS } from './progressions';
import { chordAt } from './spans';

const METERS: Meter[] = [
	{ beats: 4, unit: 4 },
	{ beats: 3, unit: 4 },
	{ beats: 6, unit: 8 },
	{ beats: 2, unit: 4 },
	{ beats: 7, unit: 8 },
	{ beats: 12, unit: 8 }
];
const four = METERS[0];
const row = (names: string, beats = 4) =>
	names.split(' ').map((chord) => ({ chord: chord === '-' ? '' : chord, beats }));
const pitches = (notes: Note[]) => notes.map((n) => n.pitch);
const inAm = { key: keyOf('Am'), meter: four };

describe('instrument lines', () => {
	it('play one note at a time, on the grid, within the instrument and the section', () => {
		const someProgressions = PROGRESSIONS.filter((_, i) => i % 5 === 0);
		for (const p of someProgressions)
			for (const meter of METERS)
				for (const kind of LINE_KINDS)
					for (const density of DENSITIES) {
						const key = keyOf(p.mode === 'major' ? 'E' : 'Gm');
						const chords = applyProgression(p, key, 5, meter);
						const notes = writeLine(kind, chords, { key, meter, density, seed: 3 });
						const where = `${kind} ${density} ${p.id} ${meter.beats}/${meter.unit}`;
						expect(notes.length, where).toBeGreaterThan(0);
						let end = 0;
						for (const n of notes) {
							expect(n.start, where).toBeGreaterThanOrEqual(end - 1e-9);
							expect(n.length, where).toBeGreaterThan(0);
							expect(n.start * 4, where).toBeCloseTo(Math.round(n.start * 4), 9);
							expect(n.pitch, where).toBeGreaterThanOrEqual(LINE_RANGES[kind][0]);
							expect(n.pitch, where).toBeLessThanOrEqual(LINE_RANGES[kind][1]);
							end = n.start + n.length;
						}
						expect(end, where).toBeLessThanOrEqual(5 * beatsPerBar(meter) + 1e-9);
					}
	});

	it('get busier with the density', () => {
		const chords = row('Am F C G Am F C G');
		for (const kind of LINE_KINDS) {
			const count = DENSITIES.map(
				(density) => writeLine(kind, chords, { ...inAm, density }).length
			);
			expect(count[0], kind).toBeLessThan(count[1]);
			expect(count[1], kind).toBeLessThan(count[2]);
		}
	});

	it('sound the chord: only its tones but for what steps between them', () => {
		const chords = row('Am Dm7 E/G# Bdim');
		for (const kind of ['bass', 'piano', 'guitar', 'keys', 'strings'] as const)
			for (const density of DENSITIES)
				for (const n of writeLine(kind, chords, { ...inAm, density })) {
					const lastOfBar = (n.start + n.length) % 4 === 0;
					if (kind === 'bass' && density === 'busy' && lastOfBar) continue;
					const chord = parseChord(chordAt(chords, n.start))!;
					const tones = [...chordClasses(chord), bassClass(chord)];
					expect(tones, `${kind} ${density} at ${n.start}`).toContain(n.pitch % 12);
				}
	});

	it('play the bass the model was measured with', () => {
		// "Am" and "F" of the probe: A,,4A,,2A,,2E,4A,,4|F,,4F,,2F,,2C,4F,,4
		const notes = writeLine('bass', row('Am F'), inAm);
		expect(pitches(notes)).toEqual([45, 45, 45, 52, 45, 41, 41, 41, 48, 41]);
		expect(notes.map((n) => n.length)).toEqual([1, 0.5, 0.5, 1, 1, 1, 0.5, 0.5, 1, 1]);
	});

	it('play the broken chords the model was measured with', () => {
		// "Am": A2c2e2c2A2c2e2c2
		const notes = writeLine('piano', row('Am F'), inAm);
		expect(pitches(notes).slice(0, 8)).toEqual([69, 72, 76, 72, 69, 72, 76, 72]);
		expect(notes.every((n) => n.length === 0.5)).toBe(true);
	});

	it('begin every chord of the bass on its lowest note', () => {
		for (const density of DENSITIES) {
			const chords = row('C G/B Am C/G');
			const notes = writeLine('bass', chords, { key: keyOf('C'), meter: four, density });
			const downbeats = notes.filter((n) => n.start % 4 === 0);
			expect(downbeats.map((n) => n.pitch % 12)).toEqual([0, 11, 9, 7]);
		}
	});

	it('step into the next chord when the bass is busy', () => {
		const notes = writeLine('bass', row('C F'), {
			key: keyOf('C'),
			meter: four,
			density: 'busy'
		});
		const f = notes.findIndex((n) => n.start === 4);
		expect(Math.abs(notes[f].pitch - notes[f - 1].pitch)).toBeLessThanOrEqual(2);
	});

	it('rest where there is no chord', () => {
		for (const kind of LINE_KINDS) {
			const notes = writeLine(kind, row('Am - - F'), inAm);
			expect(notes.some((n) => n.start < 4)).toBe(true);
			expect(notes.some((n) => n.start < 12 && n.start + n.length > 4 + 1e-9)).toBe(false);
			expect(writeLine(kind, [], inAm)).toEqual([]);
		}
	});

	it('hold strings close together', () => {
		const held = pitches(writeLine('strings', row('Am F C G'), { ...inAm, density: 'sparse' }));
		expect(held).toHaveLength(4);
		held.slice(1).forEach((p, i) => expect(Math.abs(p - held[i])).toBeLessThanOrEqual(4));
	});

	it('chords shorter than a bar get their own notes', () => {
		const notes = writeLine('bass', row('Am F', 2), inAm);
		expect(notes.filter((n) => n.start === 0 || n.start === 2).map((n) => n.pitch % 12)).toEqual([
			9, 5
		]);
	});
});

describe('a lead line', () => {
	const chords = row('Am F C E Am F C E');

	it('is the same for a seed and another for another', () => {
		const tune = (seed: number) => writeLine('lead', chords, { ...inAm, seed });
		expect(tune(4)).toEqual(tune(4));
		expect(new Set([1, 2, 3, 4, 5].map((s) => JSON.stringify(tune(s)))).size).toBe(5);
	});

	it('has chord tones on the beats and stays in the scale, bent to the chord', () => {
		const harmonic = row('Am E F E Am E C Am');
		const passing = new Set<number>();
		for (let seed = 1; seed <= 20; seed++)
			for (const density of DENSITIES)
				for (const n of writeLine('lead', harmonic, { ...inAm, density, seed })) {
					const chord = chordClasses(parseChord(chordAt(harmonic, n.start))!);
					const where = `seed ${seed} ${density} at ${n.start}`;
					const onE = chord.includes(8);
					if (n.velocity === 0.8) expect(chord, where).toContain(n.pitch % 12);
					else if (onE) passing.add(n.pitch % 12);
					else expect(scaleClasses(keyOf('Am')), where).toContain(n.pitch % 12);
				}
		// Over E the G of the scale gives way to G#; its A stays
		expect([...passing].sort((a, b) => a - b)).toEqual([0, 2, 4, 5, 8, 9, 11]);
	});

	it('has an idea that comes back, and ends on the last root', () => {
		const notes = writeLine('lead', chords, { ...inAm, seed: 2 });
		const rhythm = (bar: number) =>
			notes
				.filter((n) => Math.floor(n.start / 4) === bar)
				.map((n) => [n.start - bar * 4, n.length]);
		expect(rhythm(2)).toEqual(rhythm(0));
		expect(rhythm(4)).toEqual(rhythm(0));
		expect(notes.at(-1)!.pitch % 12).toBe(4);
	});
});

describe('drums', () => {
	it('feel each meter in its own beats', () => {
		expect(METERS.map(pulsesOf)).toEqual([
			[4, 4, 4, 4],
			[4, 4, 4],
			[6, 6],
			[4, 4],
			[4, 4, 6],
			[6, 6, 6, 6]
		]);
	});

	it('put the kick on one and the snare against it', () => {
		const at = (notes: Note[], drum: keyof typeof GM_DRUMS) =>
			notes.filter((n) => n.pitch === GM_DRUMS[drum]).map((n) => n.start);
		const one = writeDrums(1, four);
		expect(at(one, 'kick')).toEqual([0, 2]);
		expect(at(one, 'snare')).toEqual([1, 3]);
		expect(at(one, 'crash')).toEqual([0]);
		const waltz = writeDrums(1, METERS[1]);
		expect([at(waltz, 'kick'), at(waltz, 'snare')]).toEqual([[0], [1, 2]]);
		const six = writeDrums(1, METERS[2]);
		expect([at(six, 'kick'), at(six, 'snare')]).toEqual([[0], [1.5]]);
	});

	it('stay within their bars and fill the last one', () => {
		for (const meter of METERS)
			for (const density of DENSITIES) {
				const notes = writeDrums(4, meter, { density });
				const end = 4 * beatsPerBar(meter);
				expect(notes.every((n) => n.start >= 0 && n.start < end)).toBe(true);
				expect(notes.some((n) => n.pitch === GM_DRUMS.lowTom)).toBe(true);
				expect(
					writeDrums(4, meter, { density, fill: false }).some((n) => n.pitch === GM_DRUMS.lowTom)
				).toBe(false);
			}
	});
});

it('every track knows its line, or that it has none', () => {
	expect(STEM_KINDS.map(lineFor)).toEqual([
		null,
		'drums',
		'bass',
		'guitar',
		'piano',
		'keys',
		'strings',
		'lead',
		'keys',
		null
	]);
});
