import { describe, expect, it } from 'vitest';
import { asset, clip, project, section, take, tone, track } from '../../audio/test-project';
import { exportMidi } from '../../audio/export';
import { readMidi } from '../../audio/midi';
import { whatGoes } from './going';
import { midiLanes, notesPath, soundLanes } from './lanes';

const note = (start: number, pitch: number, length = 1) => ({ start, length, pitch, velocity: 1 });
const all = { first: 0, last: 1 };

describe('the map of a mix', () => {
	it('has a lane for each stem that is in it or left out, in their order', () => {
		const a = asset(tone(8, 100));
		const notes = [note(0, 60), note(4, 67)];
		const midi = take(null, 1, { origin: { type: 'midi', name: '', instrument: 'pad' }, notes });
		const tracks = [
			track([clip(0, 8, midi)], { name: '', kind: 'keys' }),
			track([], { name: 'Empty' }),
			track([clip(8, 8, take(a.id, 2), { gain: -3 })], { name: 'Muted', mute: true })
		];
		const p = project(tracks, [a], { sections: [section(2), section(2)] });
		const lanes = soundLanes(whatGoes(p, all));
		expect(lanes.map((l) => [l.name, l.stem, l.left])).toEqual([
			['Keys', 'keys', false],
			['Muted', 'other', true]
		]);
		expect(lanes[1].blocks[0]).toMatchObject({
			gain: -3,
			wave: { assetId: a.id, from: 2 * 48000, to: 6 * 48000 },
			notes: null
		});
		// the take is played from its second second, two beats in: the first note is over by then
		expect(lanes[0].blocks[0].notes).toBe(notesPath(notes, 2, 10));
		expect(lanes[0].blocks[0].notes!.match(/M/g)).toHaveLength(1);
	});
});

describe('the map of a MIDI file', () => {
	it('has the chords, the tunes and the stems that are notes', () => {
		const sections = [
			section(1, { chords: [{ chord: 'Am', beats: 2 }, { chord: '', beats: 2 }] }), // prettier-ignore
			// longer than their section: the first is cut, the next has no place
			section(1, {
				chords: [
					{ chord: 'G', beats: 9 },
					{ chord: 'D', beats: 4 }
				],
				melody: [note(0, 70)]
			})
		];
		const midi = take(null, 0, {
			origin: { type: 'midi', name: '', instrument: 'bass' },
			notes: [note(0, 40)]
		});
		const a = asset(tone(8, 100));
		const tracks = [
			track([clip(0, 8, take(a.id))], { name: 'Sound' }),
			track([clip(4, 4, midi)], { name: 'Low', kind: 'bass' })
		];
		const p = project(tracks, [a], { sections });
		const names = { chords: 'Chords', tune: 'Tune' };
		const lanes = midiLanes(p, all, whatGoes(p, all), names);
		expect(lanes.map((l) => l.name)).toEqual(['Chords', 'Tune', 'Low']);
		const end = lanes[0].blocks[1].left + lanes[0].blocks[1].width;
		expect(lanes[0].blocks.map((b) => b.text)).toEqual(['Am', 'G']);
		expect(end).toBeCloseTo(lanes[1].blocks[0].left + lanes[1].blocks[0].width, 6);
		expect(lanes[1].blocks[0].left).toBeCloseTo(lanes[2].blocks[0].left, 6);
		// without any of it there is nothing to write
		const bare = project(tracks.slice(0, 1), [a], { sections: [section(1)] });
		expect(midiLanes(bare, all, whatGoes(bare, all), names)).toEqual([]);
	});

	it('shows every track the file gets, whatever is muted or on solo', async () => {
		const midi = (instrument: string) =>
			take(null, 0, { origin: { type: 'midi', name: '', instrument }, notes: [note(0, 40)] });
		const tracks = [
			track([clip(0, 4, midi('bass'))], { name: 'Muted', mute: true }),
			track([clip(0, 4, midi('piano'))], { name: 'Beside' }),
			track([clip(0, 4, midi('pad'))], { name: 'Solo', solo: true })
		];
		const p = project(tracks, [], { sections: [section(1), section(1)] });
		const lanes = midiLanes(p, all, whatGoes(p, all), { chords: 'Chords', tune: 'Tune' });
		const file = await exportMidi(p, { voice: () => [] });
		const read = await readMidi(await file.arrayBuffer());
		expect(read.tracks.map((t) => t.name)).toEqual(['Muted', 'Beside', 'Solo']);
		expect(lanes.map((l) => l.name)).toEqual(read.tracks.map((t) => t.name));
	});
});

describe('notesPath', () => {
	it('draws higher notes higher, all inside the box', () => {
		const path = notesPath([note(0, 60), note(1, 71)], 0, 2);
		expect(path).toBe('M0 0.9167h0.5v0.0833H0zM0.5 0h0.5v0.0833H0.5z');
	});

	it('puts one note in the middle, and cuts what sticks out', () => {
		const [, x, y, w] = /^M(\S+) (\S+)h([\d.]+)v/.exec(notesPath([note(-1, 60, 9)], 0, 4))!;
		expect([+x, +w]).toEqual([0, 1]);
		expect(+y).toBeGreaterThan(0.4);
		expect(+y).toBeLessThan(0.6);
		expect(notesPath([note(5, 60)], 0, 4)).toBe('');
	});
});
