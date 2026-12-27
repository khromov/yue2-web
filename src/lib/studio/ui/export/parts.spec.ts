import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../i18n/i18n.svelte';
import { exportMidi } from '../../audio/export';
import { readMidi } from '../../audio/midi';
import { planProject } from '../../audio/plan';
import { clip, project, section, take, track } from '../../audio/test-project';
import type { Project, SectionKind } from '../../model';
import {
	fileName,
	listed,
	onlyRun,
	partName,
	runOfPart,
	runOfRange,
	spanOf,
	spanSeconds
} from './parts';

afterEach(() => setLocale('en'));

const notesOf = (p: Project) =>
	planProject(p).sources.flatMap((s) => (s.type === 'notes' ? s.notes : []));
const form = (...kinds: SectionKind[]) => kinds.map((kind) => section(2, { kind }));

describe('the part that goes out', () => {
	const p = project([], [], { sections: form('verse', 'chorus', 'verse') });

	it('is a run of sections for beats that begin and end with one', () => {
		expect(runOfRange(p, { from: 8, to: 24 })).toEqual({ first: 1, last: 2 });
		expect(runOfRange(p, { from: 8, to: 23 })).toBeNull();
		expect(runOfRange(p, { from: 3, to: 24 })).toBeNull();
		expect(runOfRange(p, null)).toBeNull();
	});

	it('is the song, the selection or the loop, and nothing where there is none', () => {
		const selected = { first: 1, last: 1 };
		const loop = { from: 0, to: 8 };
		expect(runOfPart(p, 'song', selected, loop)).toEqual({ first: 0, last: 2 });
		expect(runOfPart(p, 'sections', selected, loop)).toEqual(selected);
		expect(runOfPart(p, 'loop', selected, loop)).toEqual({ first: 0, last: 0 });
		expect(runOfPart(p, 'sections', null, loop)).toBeNull();
		expect(runOfPart(p, 'loop', selected, null)).toBeNull();
	});

	it('lets the last sounds ring where the song ends, and only there', () => {
		// a chord struck on the last beat of the song rings on
		const notes = [{ start: 7, length: 1, pitch: 60, velocity: 1 }];
		const midi = take(null, 0, { origin: { type: 'midi', name: '', instrument: 'piano' }, notes });
		const q = { ...p, tracks: [track([clip(16, 8, midi)])] };
		const plan = planProject(q);
		expect(plan.end).toBeGreaterThan(plan.frames);
		expect(spanOf(q, { first: 0, last: 2 }, plan)).toEqual({
			range: undefined,
			from: 0,
			to: plan.end
		});
		const tail = spanOf(q, { first: 1, last: 2 }, plan);
		expect([tail.from, tail.to]).toEqual([8 * 24000, plan.end]);
		// what the mixdown makes of the beats is the same frame again
		expect(Math.round(tail.range!.to * 24000)).toBe(plan.end);
		const middle = spanOf(q, { first: 1, last: 1 }, plan);
		expect(middle.range).toEqual({ from: 8, to: 16 });
		expect(spanSeconds(middle)).toBe(4);
	});

	it('is a song of its own for the MIDI file: later starts moved, clips cut at both ends', async () => {
		const notes = Array.from({ length: 24 }, (_, i) => ({
			start: i,
			length: 0.5,
			pitch: 40 + i,
			velocity: 1
		}));
		const midi = take(null, 0, { origin: { type: 'midi', name: '', instrument: 'bass' }, notes });
		const q = { ...p, tracks: [track([clip(0, 24, midi)], { name: 'Low' })] };
		const part = onlyRun(q, { first: 1, last: 1 });
		expect(part.sections.map((s) => s.kind)).toEqual(['chorus']);
		const read = await readMidi(await (await exportMidi(part, { voice: () => [] })).arrayBuffer());
		const low = read.tracks.find((t) => t.name === 'Low')!;
		expect(low.notes.map((n) => [n.pitch, n.start])).toEqual(
			Array.from({ length: 8 }, (_, i) => [48 + i, i])
		);
		expect(onlyRun(q, { first: 0, last: 2 })).toBe(q);
		// one that ends just after its section has its own last note in the next, not its first
		const over = { ...q, tracks: [track([clip(0, 8.125, midi)], { name: 'Low' })] };
		const [next] = notesOf(onlyRun(over, { first: 1, last: 1 }));
		expect([next.pitch, next.at, next.frames]).toEqual([48, 0, 3000]);
		// nor one that is longer than its clip, which is hardly heard after the line
		const hung = take(null, 0, {
			origin: midi.origin,
			notes: [
				{ ...notes[0], start: 2, length: 8, pitch: 65 },
				{ ...notes[0], start: 8, length: 0.125, pitch: 72 }
			]
		});
		for (const by of [0.05, 0.2]) {
			const short = { ...q, tracks: [track([clip(0, 8 + by, hung)])] };
			expect(notesOf(onlyRun(short, { first: 1, last: 1 })).map((n) => n.pitch)).toEqual([72]);
		}
		// a note held over the section's start is still heard in it
		const held = take(null, 0, {
			origin: midi.origin,
			notes: [{ ...notes[0], start: 6, length: 4 }]
		});
		const long = { ...q, tracks: [track([clip(0, 24, held)])] };
		expect(notesOf(onlyRun(long, { first: 1, last: 1 }))).toMatchObject([{ at: 0, frames: 48000 }]);
		// a clip that has nothing in it is gone, one of its section stays in place
		const own = { ...clip(1, 2, midi), sectionId: p.sections[2].id };
		const r = { ...p, tracks: [track([own])] };
		expect(onlyRun(r, { first: 1, last: 1 }).tracks[0].clips).toEqual([]);
		expect(onlyRun(r, { first: 1, last: 2 }).tracks[0].clips[0]).toMatchObject({
			sectionId: null,
			start: 9,
			length: 2
		});
	});
});

describe('names', () => {
	const sections = form('intro', 'verse', 'chorus', 'verse', 'bridge');

	it('calls a run by its ends and the whole song by nothing', () => {
		expect(partName({ sections }, { first: 1, last: 3 })).toBe('Verse 1 to Verse 2');
		expect(partName({ sections }, { first: 0, last: 4 })).toBe('');
	});

	it('names files after the song, as any system takes them', () => {
		expect(fileName('AC/DC: live', ['', 'stems'], '.zip')).toBe('AC DC live, stems.zip');
		expect(fileName('  ', [], '.mid')).toBe('YuE2.mid');
	});

	it('lists a few names, and how many more there are', () => {
		expect(listed(['A', 'B'])).toBe('A and B');
		expect(listed(['A', 'B', 'C', 'D'])).toBe('A, B, C, and D');
		// "and 1 more" would take as much room as the name
		expect(listed(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C, and 2 more');
	});
});
