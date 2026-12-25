import { describe, expect, it } from 'vitest';
import { asset, noise, project, section } from '../../audio/test-project';
import { newTrack } from '../../make/takes';
import { clipStart, type Project } from '../../model';
import { placeSound } from '../../state/placing';
import {
	fileKind,
	kindOfName,
	mayBeOurs,
	sameNotes,
	tempoChoices,
	usualPicks,
	withMidi,
	withSound,
	type SoundChoice
} from './files';

describe('a file by its name', () => {
	it.each([
		['Song_BASS_final.wav', 'bass'],
		['nearly-there bas.wav', 'bass'],
		['Kick + Snare.wav', 'drums'],
		['lead vox 3.mp3', 'vocals'],
		['Гітара 2.wav', 'guitar'],
		['basket.wav', 'other'],
		['Бас 1.wav', 'bass'],
		['memo 14.m4a', 'other']
	] as const)('%s is %s', (name, kind) => expect(kindOfName(name)).toBe(kind));
});

describe('files for the timeline', () => {
	it.each([
		['voice.WAV', '', 'sound'],
		['a.b.mp3', 'audio/mpeg', 'sound'],
		['take', 'audio/mp4', 'sound'],
		['line.mid', 'audio/mid', 'midi'],
		['line.MIDI', '', 'midi'],
		['line', 'audio/x-midi', 'midi'],
		['song.yue2', 'application/zip', null],
		['notes.txt', 'text/plain', null]
	])('%s (%s) is %s', (name, type, kind) => {
		expect(fileKind({ name, type })).toBe(kind);
	});

	it('takes what is dragged over it by its type, before its name is known', () => {
		expect(mayBeOurs([{ kind: 'file', type: 'audio/wav' }])).toBe(true);
		expect(mayBeOurs([{ kind: 'file', type: '' }])).toBe(true);
		expect(mayBeOurs([{ kind: 'file', type: 'image/png' }])).toBe(false);
		expect(mayBeOurs([{ kind: 'string', type: 'text/plain' }])).toBe(false);
	});
});

describe('the tempo of a file', () => {
	it('offers the reading nearest to the song first', () => {
		const all = tempoChoices({ tempo: 51.9, others: [103.8, 207.6] }, 104);
		expect(all.map((c) => c.whole)).toEqual([104, 208, 52]);
		expect(all[0].rate).toBeCloseTo(1.0019, 3);
		expect(all.map((c) => c.far)).toEqual([false, true, true]);
	});

	it('doesn’t offer the song a tempo it can’t have', () => {
		expect(tempoChoices({ tempo: 30, others: [] }, 100)[0].whole).toBeNull();
	});
});

it('keys with the same notes go together', () => {
	expect(sameNotes('Am', 'C')).toBe(true);
	expect(sameNotes('A', 'C')).toBe(false);
});

it('a MIDI file’s line that is called the melody is taken for the tune, chords are not', () => {
	const note = (start: number, pitch: number) => ({ start, length: 1, pitch, velocity: 1 });
	const line = [note(0, 60), note(1, 62), note(2, 64)];
	const chords = [note(0, 60), note(0, 64), note(0, 67)];
	const track = (name: string, notes = line) => ({ name, instrument: 'piano' as const, notes });
	const to = (...tracks: ReturnType<typeof track>[]) => usualPicks(tracks).map((p) => p.to);
	expect(to(track('Bass'), track('Lead vocal'))).toEqual(['track', 'tune']);
	expect(to(track('Voice pad', chords), track('Melody'))).toEqual(['track', 'tune']);
	expect(to(track('Piano'))).toEqual(['track']);
});

describe('a sound brought into the song', () => {
	// 8.5 s at 60 a minute with half a second before the first beat, into a song of 120
	const file = asset(noise(8.5));
	const song = project([], [], {
		sections: [section(2, { chords: [{ chord: 'Am', beats: 8 }] }), section(4)],
		key: 'Am'
	});
	const placed = placeSound(song, file, { at: 0, name: 'loop' });
	const ids = {
		trackId: placed.trackId,
		clipId: placed.clipIds[0],
		takeId: placed.takeIds[0]
	};
	const usual: SoundChoice = {
		kind: 'bass',
		time: 'as-is',
		tempo: 60,
		firstBeat: 0.5,
		key: null,
		cut: false
	};
	const lengths = (p: Project) => p.tracks[0].clips.map((c) => [clipStart(p, c), c.length]);

	it('stays as it is but for its kind', () => {
		const p = withSound(placed.project, ids, usual);
		expect(p.tracks[0].kind).toBe('bass');
		expect(lengths(p)).toEqual([[0, 17]]);
	});

	it('goes at the song’s speed, its first beat on the clip’s start', () => {
		const p = withSound(placed.project, ids, { ...usual, time: 'stretch' });
		expect(p.tempo).toBe(120);
		// eight seconds after the first beat are eight of its beats
		expect(lengths(p)).toEqual([[0, 8]]);
		expect(p.tracks[0].clips[0].takes[0]).toMatchObject({ from: 0, fit: { offset: 0.5, rate: 2 } });
	});

	it('is as long as its bars, though it was measured by a hair beside them', () => {
		const loop = asset(noise(8));
		const p = placeSound(song, loop, { at: 0, name: 'loop' });
		const all = { trackId: p.trackId, clipId: p.clipIds[0], takeId: p.takeIds[0] };
		const fitted = withSound(p.project, all, {
			...usual,
			time: 'stretch',
			tempo: 60.0002,
			firstBeat: 0
		});
		const [clip] = fitted.tracks[0].clips;
		// so it lies in its section, and goes with it
		expect([clip.length, clip.sectionId]).toEqual([8, song.sections[0].id]);
	});

	it('or the song at its speed', () => {
		const p = withSound(placed.project, ids, { ...usual, time: 'song', tempo: 60.3 });
		expect(p.tempo).toBe(60);
		expect(p.tracks[0].clips[0].takes[0].fit!.rate).toBeCloseTo(60 / 60.3);
		expect(lengths(p)[0][1]).toBeCloseTo(8.04, 2);
	});

	it('can be thought over: as it was, and later pieces where they are', () => {
		const cut = withSound(placed.project, ids, { ...usual, time: 'stretch', cut: true });
		const back = withSound(cut, ids, usual);
		expect(back.tracks[0].clips[0].takes[0]).toMatchObject({ fit: null, from: 0.5 });
		const long = placeSound(song, asset(noise(20.5)), { at: 0, name: 'long' });
		const all = { ...ids, trackId: long.trackId, clipId: long.clipIds[0], takeId: long.takeIds[0] };
		const pieces = withSound(long.project, all, { ...usual, time: 'stretch', cut: true });
		const [, second] = pieces.tracks[0].clips;
		const again = withSound(
			pieces,
			{ ...all, clipId: second.id, takeId: second.takes[0].id },
			{ ...usual, time: 'stretch', tempo: 61 }
		);
		// eight beats of 0.5 s into it, whichever tempo it has
		expect(second.takes[0].from).toBeCloseTo(4);
		expect(again.tracks[0].clips[1].takes[0].from).toBeCloseTo((4 * 61) / 60, 1);
	});

	it('takes the song to its key, and is cut where sections begin', () => {
		const p = withSound(placed.project, ids, { ...usual, key: 'Bm', cut: true });
		expect([p.key, p.sections[0].chords[0].chord]).toEqual(['Bm', 'Bm']);
		expect(lengths(p)).toEqual([
			[0, 8],
			[8, 9]
		]);
	});
});

it('a MIDI file comes in as one change: its tracks, the tune, and its tempo', () => {
	const notes = [{ start: 0, length: 1, pitch: 60, velocity: 1 }];
	const midi = {
		tempo: 97.6,
		tempos: [],
		meter: null,
		key: 'F',
		beats: 1,
		tracks: ['a', 'b', 'c'].map((name) => ({ name, instrument: 'piano' as const, notes }))
	};
	const song = project([], [], {
		sections: [section(2, { chords: [{ chord: 'C', beats: 8 }] }), section(2)]
	});
	const p = withMidi(song, midi, { picks: ['track', null, 'tune'], at: 8, tempo: 97.6, key: 'F' });
	expect(p).toMatchObject({ tempo: 98, key: 'F' });
	expect(p.tracks.map((t) => t.name)).toEqual(['a']);
	expect(clipStart(p, p.tracks[0].clips[0])).toBe(8);
	expect(p.sections.map((s) => s.melody.length)).toEqual([0, 1]);
	// the song goes to the file's key, the file's notes stay as they are
	expect(p.sections[0].chords[0].chord).toBe('F');
	expect(p.tracks[0].clips[0].takes[0].notes[0].pitch).toBe(60);
	expect(
		withMidi(song, midi, { picks: [null, null, null], at: 0, tempo: null, key: null })
	).toEqual(song);
});

it('a lone track of a MIDI file goes onto the track it was dropped on, several don’t', () => {
	const notes = [{ start: 0, length: 1, pitch: 40, velocity: 1 }];
	const track = { name: '', instrument: 'bass' as const, notes };
	const midi = { tempo: 100, tempos: [], meter: null, key: null, beats: 1, tracks: [track, track] };
	const song = project([{ ...newTrack('bass', ''), id: 'bass' }], [], { sections: [section(2)] });
	const how = { at: 0, tempo: null, key: null, trackId: 'bass' };
	const lone = withMidi(song, midi, { ...how, picks: ['track', 'tune'] });
	expect(lone.tracks.map((t) => [t.id, t.clips.length])).toEqual([['bass', 1]]);
	expect(withMidi(song, midi, { ...how, picks: ['track', 'track'] }).tracks).toHaveLength(3);
});
