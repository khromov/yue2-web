import { describe, expect, it } from 'vitest';
import type { Project } from '../model';
import { asset, clip, take, track } from '../audio/test-project';
import { testSection, testSong } from '../make/test-tools';
import { linesFor, refusalOf, type Order } from './orders';
import { runOfPick, idsOf } from './runs';

const sections = [testSection('verse', 4), testSection('chorus', 4), testSection('outro', 2)];
const [verse, chorus, outro] = sections;
const sound = asset([new Float32Array(10)]);
const line = take(null, 0, {
	origin: { type: 'midi', name: '', instrument: 'lead' },
	notes: [{ start: 1, length: 1, pitch: 60, velocity: 1 }]
});
const hum = take(sound.id, 0, { origin: { type: 'recording', latency: 0 } });
const held = clip(0, 16, hum, { sectionId: chorus.id, takes: [hum, line] });
const p: Project = testSong(sections, { assets: [sound], tracks: [track([held], { id: 'lead' })] });

const stem = (o: Partial<Extract<Order, { kind: 'stem' }>>): Extract<Order, { kind: 'stem' }> => ({
	kind: 'stem',
	trackId: null,
	stem: 'bass',
	style: null,
	first: verse.id,
	last: chorus.id,
	takes: 1,
	notes: { from: 'chords' },
	clean: false,
	use: 'auto',
	...o
});
const song: Order = { kind: 'song', takes: 1, use: 'auto', tune: 'new' };

describe('what stands against an order', () => {
	it.each<[string, Order, Project, ReturnType<typeof refusalOf>]>([
		['a song', song, p, null],
		['a song without sections', song, { ...p, sections: [] }, 'no-sections'],
		['a song of 7 minutes and more', song, { ...p, tempo: 5 }, 'too-long'],
		['a bass', stem({}), p, null],
		[
			'a bass without chords',
			stem({}),
			{ ...p, sections: sections.map((s) => ({ ...s, chords: [] })) },
			'nothing-to-play'
		],
		['drums, which need none', stem({ stem: 'drums', first: outro.id, last: outro.id }), p, null],
		['a voice', stem({ stem: 'vocals' }), p, null],
		[
			'a voice without words',
			stem({ stem: 'vocals', first: outro.id, last: outro.id }),
			p,
			'nothing-to-sing'
		],
		['sections the wrong way round', stem({ first: outro.id, last: verse.id }), p, 'gone'],
		['a track that is gone', stem({ trackId: 'x' }), p, 'gone'],
		// it is listened to before
		['a stem from a recording', stem({ notes: { from: 'take', takeId: hum.id } }), p, null],
		['a stem from a take that is gone', stem({ notes: { from: 'take', takeId: 'x' } }), p, 'gone'],
		['notes of a recording', { kind: 'notes', takeId: hum.id }, p, null],
		['notes of MIDI', { kind: 'notes', takeId: line.id }, p, 'no-sound'],
		['a split of no song', { kind: 'split', songId: 'x', splitter: 'htdemucs' }, p, 'gone']
	])('%s', (_what, order, project, refusal) => {
		expect(refusalOf(project, order)).toBe(refusal);
	});
});

it('takes the notes of the very take it is asked for, whatever plays on the clip', () => {
	const run = { first: 0, last: 1 };
	const lines = linesFor(p, stem({ notes: { from: 'take', takeId: line.id } }), run)!;
	expect(lines.map((l) => l.map((n) => n.start))).toEqual([[], [1]]);
	expect(linesFor(p, stem({ notes: { from: 'track', trackId: 'lead' } }), run)).toEqual([[], []]);
	expect(linesFor(p, stem({}), run)).toBe(undefined);
});

describe('selected sections', () => {
	const pick = { anchor: chorus.id, head: verse.id };
	it('are a run whichever way they were picked, and stay with their sections', () => {
		expect(runOfPick(p, pick)).toEqual({ first: 0, last: 1 });
		const moved = { sections: [outro, chorus, verse] };
		expect(idsOf(moved, runOfPick(moved, pick))).toEqual([chorus.id, verse.id]);
	});
	it('are what is left of them, and none when all are gone', () => {
		expect(runOfPick({ sections: [verse, outro] }, pick)).toEqual({ first: 0, last: 0 });
		expect(runOfPick({ sections: [outro] }, pick)).toBe(null);
		expect(idsOf(p, null)).toEqual([]);
	});
});
