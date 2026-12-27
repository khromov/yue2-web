import { describe, expect, it } from 'vitest';
import type { Note, Project, Take } from '../model';
import type { Recording, Round } from '../audio/recording';
import { recordedTake } from '../audio/recording';
import { asset } from '../audio/test-project';
import {
	addSection,
	moveSection,
	removeSection,
	resizeSection,
	setMeter,
	splitSection
} from '../make/sections';
import { frozen, misplaced, testSection, testSong } from '../make/test-tools';
import { findClip } from './edits';
import { placeMidi, placeRecording, placeSound, placeTune, type Placed } from './placing';

// 100 BPM: a beat is 0.6 s. Two sections of 4 bars, beats 0 to 16 to 32
const song = () => frozen(testSong([testSection('verse', 4), testSection('chorus', 4)]));
const note = (start: number, length = 1, pitch = 60): Note => ({
	start,
	length,
	pitch,
	velocity: 1
});

function record(
	p: Project,
	rounds: Round[],
	trackId: string | null = null,
	then?: Project
): Placed {
	const sound = asset([new Float32Array(48000)]);
	const recording = { latency: 0.02 } as Recording;
	const take = (round: Round): Take => recordedTake(recording, round, sound.id);
	return placeRecording(p, rounds, sound, take, { trackId, then });
}
/** Seconds into the sound at a beat of the song, by what plays there. */
function heard(p: Project, clipId: string, beat: number, starts = [0, 16]): number {
	const { clip } = findClip(p, clipId)!;
	const i = p.sections.findIndex((s) => s.id === clip.sectionId);
	const at = (i < 0 ? 0 : starts[i]) + clip.start;
	return clip.takes.find((t) => t.id === clip.active)!.from + (beat - at) * 0.6;
}

const index = (p: Project, id: string | null) => p.sections.findIndex((s) => s.id === id);
/** Every clip of the first track, in the song's order: its section, its place, its takes' places. */
const laid = (p: Project) =>
	p.tracks[0].clips
		.map((c) => ({
			section: index(p, c.sectionId),
			at: [c.start, c.length].map((beats) => beats.toFixed(6)),
			takes: c.takes.map((t) => t.from.toFixed(6)),
			active: c.takes.findIndex((t) => t.id === c.active)
		}))
		.sort((a, b) => a.section - b.section);

describe('a recording', () => {
	it('becomes a clip on each section it goes over, all of one sound', () => {
		const p = song();
		const placed = record(p, [{ start: 6, length: 20, from: 3 }]);
		const clips = placed.project.tracks[0].clips;
		expect(clips.map((c) => [c.sectionId, c.start, c.length])).toEqual([
			[p.sections[0].id, 6, 10],
			[p.sections[1].id, 0, 10]
		]);
		expect(clips.map((c) => heard(placed.project, c.id, 20))).toEqual(
			clips.map(() => expect.closeTo(3 + 14 * 0.6, 9) as number)
		);
		expect(placed.project.tracks[0].kind).toBe('recording');
		expect(misplaced(placed.project)).toEqual([]);
	});

	it('goes on past the last section by itself, and leaves out what is only a scrap', () => {
		const p = song();
		const clips = record(p, [{ start: 15.8, length: 20, from: 0 }]).project.tracks[0].clips;
		expect(clips.map((c) => [c.sectionId, c.start, c.length])).toEqual([
			[p.sections[1].id, 0, 16],
			[null, 32, expect.closeTo(3.8, 9)]
		]);
	});

	it('over a loop plays the last whole round where it was stopped in the middle of one', () => {
		const p = song();
		// 20 s of sound: rounds of 9.6 s from 0 and 9.6 s on, and a stub
		const sound = asset([new Float32Array(48000 * 20)]);
		const take = (r: Round) => recordedTake({ latency: 0.02 } as Recording, r, sound.id);
		const rounds = [0, 1, 2].map((i) => ({
			start: 16,
			length: i < 2 ? 16 : 1.2,
			from: i * 9.6
		}));
		const heardOf = (some: Round[]) => {
			const { project, takeIds } = placeRecording(p, some, sound, take);
			return takeIds.indexOf(project.tracks[0].clips[0].active!);
		};
		expect(heardOf(rounds)).toBe(1);
		expect(heardOf(rounds.slice(0, 2))).toBe(1);
		// all there is
		expect(heardOf(rounds.slice(2))).toBe(0);
	});

	it('is one take a round on one clip, the newest heard', () => {
		const p = song();
		const rounds = [0, 1, 2].map((i) => ({ start: 16, length: 16, from: i * 9.6 }));
		const placed = record(p, rounds);
		const [clip, ...more] = placed.project.tracks[0].clips;
		expect(more).toEqual([]);
		expect(clip.takes.map((t) => t.from)).toEqual([0, 9.6, 19.2]);
		expect(clip.active).toBe(clip.takes[2].id);
		expect([placed.clipIds, placed.takeIds.length]).toEqual([[clip.id], 3]);
	});

	it('is one more take where there is a clip, which grows to hold it, with the old ones in place', () => {
		const p = song();
		const first = record(p, [{ start: 4, length: 8, from: 2 }]);
		const clipId = first.clipIds[0];
		const second = record(first.project, [{ start: 2, length: 6, from: 1 }], first.trackId);
		const { clip } = findClip(second.project, clipId)!;
		expect([clip.start, clip.length, clip.takes.length]).toEqual([2, 10, 2]);
		expect(heard(second.project, clipId, 3)).toBeCloseTo(1.6, 9);
		// the first one plays what it did, where it did
		const old = { ...clip, active: clip.takes[0].id };
		const back = {
			...second.project,
			tracks: [{ ...second.project.tracks[0], clips: [old] }]
		};
		expect(heard(back, clipId, 5)).toBeCloseTo(heard(first.project, clipId, 5), 9);
		expect(misplaced(second.project)).toEqual([]);
	});

	it('kept until later goes where it would be, had it been there while the song was changed', () => {
		const then = song();
		const [verse, chorus] = then.sections.map((s) => s.id);
		const after = (p: Project, id: string) => p.sections[index(p, id) + 1].id;
		const changes: Record<string, (p: Project) => Project> = {
			shorter: (p) => resizeSection(p, chorus, 2),
			split: (p) => splitSection(p, verse, 1),
			'split twice': (p) => {
				const q = splitSection(p, chorus, 2);
				return splitSection(q, after(q, chorus), 1);
			},
			'split and made shorter': (p) => {
				const q = splitSection(p, chorus, 1);
				return resizeSection(q, after(q, chorus), 2);
			},
			'split and moved': (p) => moveSection(splitSection(p, verse, 3), chorus, 0),
			'another meter': (p) => setMeter(p, { beats: 3, unit: 4 }),
			'split, in another meter': (p) => setMeter(splitSection(p, verse, 2), { beats: 3, unit: 4 }),
			'with one more behind it': (p) => addSection(p, testSection('chorus', 4)),
			'without one of the two': (p) => removeSection(p, chorus),
			'made shorter, with another behind it': (p) =>
				addSection(resizeSection(p, verse, 2), testSection('bridge', 2), 1)
		};
		const rounds = [0, 1].map((i) => ({ start: 6, length: 24, from: 3 + i * 14.4 }));
		for (const [name, change] of Object.entries(changes)) {
			// beside a take that was there before, and by itself
			for (const before of [then, record(then, rounds.slice(0, 1)).project]) {
				const trackId = before.tracks[0]?.id;
				const first = change(record(before, rounds, trackId).project);
				const kept = record(change(before), rounds, trackId, before).project;
				expect([name, laid(kept)]).toEqual([name, laid(first)]);
				expect(misplaced(kept)).toEqual([]);
			}
		}
	});

	it('kept until later stands where it was sung, when all the bars it was sung to are gone', () => {
		const then = song();
		const [, { id }] = then.sections;
		const kept = (p: Project, start: number) =>
			record(p, [{ start, length: 31 - start, from: 0 }], null, then).project.tracks[0].clips.map(
				(c) => [c.sectionId, c.start, c.length]
			);
		expect(kept(resizeSection(then, id, 2), 25)).toEqual([[null, 25, 6]]);
		// begun a little early, in a section that is still there: that alone is not what was sung
		expect(kept(removeSection(then, id), 15.7)).toEqual([[null, 16, 15]]);
	});

	it('changes nothing of the project it is given', () => {
		const p = song();
		expect(() => record(p, [{ start: 0, length: 40, from: 0 }])).not.toThrow();
	});
});

it('puts a file on a track named after it, with the section it fits in', () => {
	const p = song();
	// 6 s are 10 beats
	const placed = placeSound(p, asset([new Float32Array(6 * 48000)]), { at: 16, name: 'Loop' });
	const [track] = placed.project.tracks;
	expect([track.name, track.kind]).toEqual(['Loop', 'other']);
	expect(track.clips[0]).toMatchObject({ sectionId: p.sections[1].id, start: 0, length: 10 });
	expect(placed.project.assets.length).toBe(1);
});

describe('MIDI', () => {
	const file = [
		{ name: 'Bass', instrument: 'bass' as const, notes: [note(0, 1, 40), note(20, 2, 43)] },
		{ name: '', instrument: 'lead' as const, notes: [note(1), note(1, 1, 64), note(17, 9, 67)] }
	];

	it('comes in as clips the app plays', () => {
		const { project, placed } = placeMidi(song(), file, [{ track: 0, to: 'track' }], 4);
		expect(placed.length).toBe(1);
		const [track] = project.tracks;
		expect([track.name, track.kind]).toEqual(['Bass', 'bass']);
		expect(track.clips[0]).toMatchObject({ sectionId: null, start: 4, length: 22 });
		expect(track.clips[0].takes[0].notes).toEqual(file[0].notes);
	});

	it('or as the sections’ tunes: one voice, the higher of two, held to each section', () => {
		const p = song();
		const { project } = placeMidi(p, file, [{ track: 1, to: 'tune' }], 0);
		expect(project.sections[0].melody).toEqual([note(1, 1, 64)]);
		expect(project.sections[1].melody).toEqual([note(1, 9, 67)]);
		expect(project.tracks).toEqual([]);
		// sections it has nothing for keep theirs
		const again = placeTune(project, [note(0, 1, 50)], 0);
		expect(again.sections[1]).toBe(project.sections[1]);
	});
});
