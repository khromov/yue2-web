import { describe, expect, it } from 'vitest';
import { frozen } from '../../make/test-tools';
import type { Project } from '../../model';
import {
	balanceOf,
	isHeard,
	piecesOf,
	placeOf,
	setOffset,
	sum,
	type Loud,
	type Piece
} from './balance';
import { clip, deskSong, SECONDS, take, track } from './test-desk';

const RATE = 48000;

describe('the pieces of a song', () => {
	it('are what each clip plays in its section, wherever its sound has it', () => {
		const p = frozen(deskSong(['bass']));
		const pieces = piecesOf(p);
		expect(pieces.map((x) => [x.sectionId, x.seconds])).toEqual(
			p.sections.map((s) => [s.id, SECONDS])
		);
		expect(pieces.map((x) => x.what)).toEqual(
			[0, 1].map((i) => ({
				type: 'sound',
				assetId: 'bass',
				from: i * SECONDS * RATE,
				frames: SECONDS * RATE
			}))
		);
	});

	it('are read as stored where the song plays them stretched', () => {
		const p = deskSong([]);
		const fit = { offset: 0.1, rate: 1.02, confidence: 1 };
		const slow = take('bass', { fit, from: SECONDS });
		const [piece] = piecesOf({
			...p,
			assets: deskSong(['bass']).assets.map((a) => ({ ...a, frames: 20 * RATE })),
			tracks: [track('bass', [clip(p.sections[1].id, slow)])]
		});
		// beat b is heard at offset + b * rate
		const { from, frames } = piece.what;
		expect(from / RATE).toBeCloseTo(0.1 + SECONDS * 1.02, 3);
		expect(frames / RATE).toBeCloseTo(SECONDS * 1.02, 3);
	});

	it('of one clip over two sections are two, and what only rings over is none', () => {
		const p = deskSong(['recording']);
		const long = (length: number): Project => ({
			...p,
			tracks: [track('recording', [clip(null, take('recording'), { length })])]
		});
		expect(piecesOf(long(16)).map((x) => x.sectionId)).toEqual(p.sections.map((s) => s.id));
		expect(piecesOf(long(8.3)).map((x) => x.sectionId)).toEqual([p.sections[0].id]);
	});

	it('of notes keep their key when their section moves, and change it with the notes', () => {
		const p = deskSong([]);
		const midi = (pitch: number) =>
			take('', {
				assetId: null,
				origin: { type: 'midi', name: '', instrument: 'piano' },
				notes: [{ start: 1, length: 1, pitch, velocity: 0.8 }]
			});
		const keyOf = (i: number, pitch: number) =>
			piecesOf({ ...p, tracks: [track('piano', [clip(p.sections[i].id, midi(pitch))])] })[0].key;
		expect(keyOf(1, 60)).toBe(keyOf(0, 60));
		expect(keyOf(1, 61)).not.toBe(keyOf(0, 60));
	});
});

/** Bass at -20 and -26 dB, a voice in the second section alone. */
const p = frozen(deskSong(['vocals', 'bass']));
const [verse, chorus] = p.sections.map((s) => s.id);
const pieces = piecesOf(p);
const keyOf = (kind: string, sectionId: string) =>
	pieces.find((x) => x.sectionId === sectionId && x.key.startsWith(kind))!.key;
const known = new Map<string, Loud>([
	[keyOf('vocals', verse), null],
	[keyOf('vocals', chorus), -23],
	[keyOf('bass', verse), -26],
	[keyOf('bass', chorus), -20]
]);
const balance = (q: Project, of: readonly Piece[] = pieces) =>
	balanceOf(q, of, (k) => known.get(k));
const [vocals, bass] = p.tracks;
const withTrack = (id: string, over: object): Project => ({
	...p,
	tracks: p.tracks.map((t) => (t.id === id ? { ...t, ...over } : t))
});

describe('the balance', () => {
	it('of a stem is louder and quieter than the mean of its powers, its rests left out', () => {
		const { tracks } = balance(p);
		expect(tracks[vocals.id]).toEqual({ whole: -23, sections: { [verse]: null, [chorus]: -23 } });
		const mean = 10 * Math.log10((10 ** -2.6 + 10 ** -2) / 2);
		expect(tracks[bass.id].whole).toBeCloseTo(mean, 9);
	});

	it('follows the faders and the clips’ own gains', () => {
		const turned = { ...bass, level: -6, clips: [{ ...bass.clips[0], gain: 4 }, bass.clips[1]] };
		expect(balance(withTrack(bass.id, turned)).tracks[bass.id].sections).toEqual({
			[verse]: -28,
			[chorus]: -26
		});
		// a fader right at the measured level is no silence
		const up = withTrack(vocals.id, { clips: vocals.clips.map((c) => ({ ...c, gain: 23 })) });
		expect(balance(up).tracks[vocals.id].whole).toBe(0);
	});

	it('of a stem turned all the way down is silence', () => {
		expect(balance(withTrack(bass.id, { level: -60 })).tracks[bass.id]).toEqual({
			whole: null,
			sections: { [verse]: null, [chorus]: null }
		});
	});

	it('of all together adds up what is heard', () => {
		const { mix } = balance(p);
		expect(mix.sections[verse]).toBeCloseTo(-26, 9);
		expect(mix.sections[chorus]).toBeCloseTo(10 * Math.log10(10 ** -2.3 + 10 ** -2), 9);
		const alone = balance(withTrack(bass.id, { mute: true })).mix.sections;
		expect(alone[verse]).toBeNull();
		expect(alone[chorus]).toBeCloseTo(-23, 9);
		expect(balance(withTrack(vocals.id, { solo: true })).mix.sections[chorus]).toBeCloseTo(-23, 9);
	});

	it('says nothing of what isn’t measured yet', () => {
		expect(balanceOf(p, pieces, () => undefined)).toEqual({
			tracks: Object.fromEntries(p.tracks.map((t) => [t.id, { whole: null, sections: {} }])),
			mix: { whole: null, sections: {} }
		});
	});

	it('knows who is heard: muted wins over solo', () => {
		const [a, b] = [
			{ mute: false, solo: false },
			{ mute: true, solo: true }
		];
		expect([isHeard(a, [a]), isHeard(a, [a, b]), isHeard(b, [a, b])]).toEqual([true, false, false]);
		expect(sum([null, null])).toBeNull();
	});
});

describe('a section’s own level', () => {
	it('is that of its clips there, turned together', () => {
		const half = (start: number, gain: number) =>
			clip(verse, take('bass'), { start, length: 4, gain });
		const q = withTrack(bass.id, { clips: [half(0, -2), half(4, 1.04), bass.clips[1]] });
		const place = placeOf(q.tracks[1], verse, piecesOf(q));
		if (place.type !== 'own') throw new Error(place.type);
		expect(place).toMatchObject({ gain: -2 });
		expect(place.clipIds.length).toBe(2);
		const turned = setOffset(q, place, 1);
		expect(turned.tracks[1].clips.map((c) => c.gain)).toEqual([1, 4, 0]);
		expect(setOffset(q, place, -2)).toBe(q);
	});

	it('is not there without a sound, nor for one clip over several sections', () => {
		const long = clip(null, take('bass'), { length: 16 });
		const q = withTrack(bass.id, { clips: [long] });
		expect(placeOf(q.tracks[1], verse, piecesOf(q))).toEqual({ type: 'shared', clipId: long.id });
		const silent = withTrack(bass.id, { clips: [{ ...bass.clips[0], active: null }] });
		expect(placeOf(silent.tracks[1], verse, piecesOf(silent))).toEqual({ type: 'none' });
	});
});
