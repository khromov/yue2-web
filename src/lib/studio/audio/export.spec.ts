import { describe, expect, it } from 'vitest';
import { cleanName, exportMidi, WayThrough } from './export';
import { readMidi } from './midi';
import { heardTracks, renderMix } from './mixdown';
import { mixOf, planProject } from './plan';
import { memorySource } from './sound';
import { clip, project, section, take, track } from './test-project';

describe('exportMidi', () => {
	it('has the chords, the tune and the chosen MIDI takes where they are in the song', async () => {
		const tune = [{ start: 1, length: 1, pitch: 72, velocity: 1 }];
		const [one, two] = [
			section(1, { chords: [{ chord: '', beats: 4 }] }),
			section(1, { chords: [{ chord: 'Am', beats: 3 }, { chord: 'G', beats: 1 }], melody: tune }) // prettier-ignore
		];
		const notes = [
			{ start: 0, length: 1, pitch: 40, velocity: 1 },
			{ start: 1, length: 8, pitch: 41, velocity: 1 }
		];
		const midi = take(null, 0, { origin: { type: 'midi', name: '', instrument: 'bass' }, notes });
		const other = take(null, 0, { origin: { type: 'midi', name: '', instrument: 'pad' }, notes });
		const c = { ...clip(1, 2, midi, { sectionId: two.id }), takes: [other, midi] };
		const p = project([track([c], { name: 'Low' })], [], { sections: [one, two], tempo: 93 });
		const voice = (chord: string) => (chord === 'Am' ? [57, 60, 64] : [55, 59, 62]);
		const file = await exportMidi(p, { voice });
		const read = await readMidi(await file.arrayBuffer());
		expect(read.tempo).toBeCloseTo(93, 3);
		const parts = Object.fromEntries(
			read.tracks.map((t) => [t.name, t.notes.map((n) => [n.pitch, n.start])])
		);
		expect(parts).toEqual({
			Chords: [[57, 4], [60, 4], [64, 4], [55, 7], [59, 7], [62, 7]], // prettier-ignore
			Melody: [[72, 5]],
			Low: [[40, 5], [41, 6]] // prettier-ignore
		});
		expect(read.tracks.find((t) => t.name === 'Low')).toMatchObject({ instrument: 'bass' });
		// the last one ends with its clip
		expect(read.tracks.find((t) => t.name === 'Low')!.notes[1].length).toBe(1);
	});
});

it('starts the chords of every section where it begins, however many the one before has', async () => {
	const c = (chord: string, beats: number) => ({ chord, beats });
	const sections = [
		section(4), // none: the model finds them
		section(1, { chords: [c('C', 2)] }),
		section(1, { chords: [c('F', 3), c('G', 3)] }),
		section(1, { chords: [c('C', 4)] })
	];
	const pitches: Record<string, number> = { C: 60, F: 65, G: 67 };
	const file = await exportMidi(project([], [], { sections }), {
		voice: (chord) => [pitches[chord]]
	});
	const { tracks } = await readMidi(await file.arrayBuffer());
	expect(tracks[0].notes.map((n) => [n.pitch, n.start])).toEqual([
		[60, 16],
		[65, 20],
		[67, 23],
		[60, 24]
	]);
	expect(tracks[0].notes[2].length).toBeLessThanOrEqual(1);
});

it('exports the tracks that are heard', () => {
	const tracks = [track([]), track([], { mute: true }), track([], { level: -60 })];
	const p = project(tracks, []);
	expect(heardTracks(p)).toEqual([tracks[0].id]);
	expect(heardTracks(p, { tracks: [tracks[1].id] })).toEqual([tracks[1].id]);
});

it('makes room for an hour of sound at the most, whatever length a project from a file says', async () => {
	const frames = async (bars: number) => {
		const p = project([], [], { sections: [section(bars)], tempo: 60 });
		return (await renderMix(planProject(p), mixOf(p), memorySource(new Map())))[0].length;
	};
	// a bar takes 4 seconds
	await expect(frames(901)).rejects.toThrow('longer than an hour');
	expect(await frames(1)).toBe(4 * 48000);
});

it('makes names that every file system takes', () => {
	expect(cleanName('  AC/DC: "live"?  ')).toBe('AC DC live');
	expect(cleanName('..Пісня №1.')).toBe('Пісня №1');
	expect(cleanName('///')).toBe('');
	// not half an emoji at the end, nor the space before a word that is cut off
	expect(cleanName('x'.repeat(99) + '🎵🎵')).toBe('x'.repeat(99) + '🎵');
	expect(cleanName('x'.repeat(99) + ' y')).toBe('x'.repeat(99));
	expect(['Aux', 'com1', 'Auxiliary'].map(cleanName)).toEqual(['Aux_', 'com1_', 'Auxiliary']);
});

describe('the way through something that may be made again', () => {
	it('is even when it is made once', () => {
		const told: number[] = [];
		const way = new WayThrough(4, (f) => told.push(f));
		way.within(0.5);
		for (let i = 0; i < 4; i++) way.next();
		expect(told).toEqual([0.125, 0.25, 0.5, 0.75, 1]);
	});

	it('goes on, and never back, when it is made twice', () => {
		const told: number[] = [];
		const way = new WayThrough(3, (f) => told.push(f));
		way.next();
		way.next();
		way.again();
		way.next();
		way.start();
		for (let i = 0; i < 3; i++) {
			way.within(0.5);
			way.next();
		}
		expect(told).toEqual([...told].sort((a, b) => a - b));
		expect(told.at(-1)).toBeCloseTo(1);
		// a quarter of the last third for each of the four parts that were left
		expect(told[2]).toBeCloseTo(2 / 3 + 1 / 12);
	});
});
