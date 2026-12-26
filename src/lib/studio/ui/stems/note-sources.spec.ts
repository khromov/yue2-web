import { describe, expect, it } from 'vitest';
import { newClip, newTrack } from '../../make/takes';
import { testSection, testSong } from '../../make/test-tools';
import type { Note, Project, StemKind, Take, TakeOrigin, Track } from '../../model';
import { chosenNotes, notesFor, noteSources, usualNotes } from './note-sources';

const NOTE: Note = { start: 0, length: 1, pitch: 60, velocity: 1 };
const RECORDED: TakeOrigin = { type: 'recording', latency: 0 };

/** Three sections of two bars. */
const song = () => testSong(['verse', 'chorus', 'outro'].map((k) => testSection(k as 'verse', 2)));

function track(
	p: Project,
	kind: StemKind,
	takes: [section: number, id: string, origin: TakeOrigin, notes: Note[]][]
): Track {
	return {
		...newTrack(kind, ''),
		id: kind,
		clips: takes.map(([section, id, origin, notes]) => {
			const take = { id, createdAt: 0, origin, assetId: id, from: 0, fit: null, notes };
			return {
				...newClip(p.sections[section], 8),
				takes: [{ ...take, madeFor: null, kept: false } satisfies Take],
				active: id
			};
		})
	};
}

const first = { first: 0, last: 0 };
const both = { first: 0, last: 1 };

describe('where notes can come from', () => {
	it('is a recording over the sections, listened to first when nobody has', () => {
		const p = song();
		const tracks = [track(p, 'recording', [[0, 'r', RECORDED, []]])];
		expect(noteSources({ ...p, tracks }, first, 'bass')).toEqual([
			{ trackId: 'recording', notes: { from: 'take', takeId: 'r' }, unheard: ['r'] }
		]);
	});

	it('is the whole track once all its notes are known, of MIDI too', () => {
		const p = song();
		const midi: TakeOrigin = { type: 'midi', name: '', instrument: 'piano' };
		const tracks = [
			track(p, 'recording', [
				[0, 'r', RECORDED, [NOTE]],
				[1, 'm', midi, [NOTE]]
			])
		];
		expect(noteSources({ ...p, tracks }, both, null)).toEqual([
			{ trackId: 'recording', notes: { from: 'track', trackId: 'recording' }, unheard: [] }
		]);
	});

	it('is nothing yet when several recordings are still to be listened to', () => {
		const p = song();
		const tracks = [
			track(p, 'recording', [
				[0, 'a', RECORDED, []],
				[1, 'b', RECORDED, []]
			])
		];
		const [found] = noteSources({ ...p, tracks }, both, null);
		expect(found).toEqual({ trackId: 'recording', notes: null, unheard: ['a', 'b'] });
	});

	it('is no stem of the band, not the track itself, and nothing beside the sections', () => {
		const p = song();
		const tracks = [
			track(p, 'piano', [[0, 's', { type: 'split', songId: 'x' }, []]]),
			track(p, 'bass', [[0, 'own', RECORDED, []]]),
			track(p, 'recording', [[2, 'later', RECORDED, []]])
		];
		expect(noteSources({ ...p, tracks }, both, 'bass')).toEqual([]);
	});
});

describe('the notes an order gets', () => {
	const p = song();
	const own = track(p, 'bass', [[0, 'b', { type: 'split', songId: 'x' }, []]]);
	const drums = track(p, 'drums', [[0, 'd', { type: 'split', songId: 'x' }, []]]);
	const voice = track(p, 'recording', [[0, 'r', RECORDED, []]]);
	const q = { ...p, tracks: [own, drums, voice] };

	it('are what was chosen', () => {
		expect(notesFor(q, own, first, 'chords')).toEqual({ from: 'chords' });
		expect(notesFor(q, own, first, 'own')).toEqual({ from: 'take', takeId: 'b' });
		expect(notesFor(q, own, first, { trackId: 'recording' })).toEqual({
			from: 'take',
			takeId: 'r'
		});
	});

	it('are none where nothing plays, or the other track is gone', () => {
		expect(notesFor(q, own, { first: 1, last: 1 }, 'own')).toBeNull();
		expect(notesFor(q, own, first, { trackId: 'gone' })).toBeNull();
	});

	it('are the person’s own where they put some on the track, unless told', () => {
		const mine = track(p, 'bass', [
			[0, 'm', { type: 'midi', name: '', instrument: 'bass' }, [NOTE]]
		]);
		expect(usualNotes({ ...p, tracks: [mine] }, mine, first)).toBe('own');
		expect(usualNotes({ ...p, tracks: [mine] }, mine, { first: 1, last: 1 })).toBe('chords');
		expect(usualNotes(q, own, first)).toBe('chords');
	});

	it('are never asked for drums', () => {
		expect(notesFor(q, drums, first, 'own')).toEqual({ from: 'chords' });
	});

	it('are never the chords in place of recordings nobody has listened to yet', () => {
		const sung = track(p, 'recording', [
			[0, 'a', RECORDED, []],
			[1, 'b', RECORDED, []]
		]);
		const from = { trackId: 'recording' };
		const r = { ...p, tracks: [own, sung] };
		expect(chosenNotes(r, own, both, { from, density: 'medium' })).toEqual({ from, notes: null });
		// one alone is listened to when its turn comes
		expect(chosenNotes(r, own, first, { from }).notes).toEqual({ from: 'take', takeId: 'a' });
	});

	it('are the chords where what was chosen is not over the sections, as the panel shows', () => {
		const from = { trackId: 'recording' };
		const last = { first: 2, last: 2 };
		const chords = { from: 'chords', notes: { from: 'chords', density: 'sparse' } };
		expect(chosenNotes(q, own, last, { from, density: 'sparse' })).toEqual(chords);
		expect(chosenNotes(q, own, last, { from: 'own', density: 'sparse' })).toEqual(chords);
		expect(chosenNotes(q, drums, first, { from, density: 'sparse' })).toEqual({
			from: 'chords',
			notes: { from: 'chords' }
		});
	});
});
