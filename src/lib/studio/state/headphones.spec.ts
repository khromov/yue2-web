import { describe, expect, it } from 'vitest';
import { asset, clip, noise, project, section, take, track } from '../audio/test-project';
import { mixOf, planProject } from '../audio/plan';
import type { Note } from '../model';
import {
	GUIDE,
	inHeadphones,
	NOTES_TRACK,
	TUNE_TRACK,
	withNotes,
	type Headphones
} from './headphones';

const usual: Headphones = { own: {}, silent: null, tune: null, tuneLevel: -6 };
const note = (start: number, pitch = 60): Note => ({ start, length: 1, pitch, velocity: 0.8 });

const sound = asset(noise(4));
const drums = track([clip(0, 4, take(sound.id))], { id: 'drums', level: -3 });
const bass = track([clip(0, 4, take(sound.id))], { id: 'bass', solo: true });
const chords = track([clip(0, 4, take(sound.id))], { id: 'guide-chords', level: -5 });
const p = project([drums, bass, chords], [sound], { sections: [section(2), section(1)] });

/** What the player would do with it: the loudness of every track, 0 for silence. */
const gains = (q: typeof p) =>
	Object.fromEntries(mixOf(q).tracks.map((t) => [t.id, Math.round(t.gain * 1000) / 1000]));

describe('in the headphones', () => {
	it('is what the project sounds like until something is set, solos too', () => {
		expect(gains(inHeadphones(p, usual))).toEqual(gains(p));
	});

	it('takes levels and switches of its own, and leaves the project alone', () => {
		const heard = inHeadphones(p, {
			...usual,
			own: { drums: { on: true, level: 0 }, bass: { on: false }, [GUIDE]: { on: true, level: -1 } }
		});
		expect(gains(heard)).toEqual({ drums: 1, bass: 0, 'guide-chords': 0.501 });
		expect(p.tracks.map((t) => [t.level, t.solo])).toEqual([
			[-3, false],
			[0, true],
			[-5, false]
		]);
	});

	it('leaves out the track that is recorded to, also when it was switched on', () => {
		const heard = inHeadphones(p, { ...usual, silent: 'bass', own: { bass: { on: true } } });
		expect(gains(heard).bass).toBe(0);
	});

	it('plays the tune where a section has one, in place of the guide’s own', () => {
		const guided = {
			...p,
			tracks: [...p.tracks, track([], { id: 'guide-tune' })]
		};
		const heard = inHeadphones(guided, { ...usual, tune: [[], [note(1)]] });
		expect(heard.tracks.some((t) => t.id === 'guide-tune')).toBe(false);
		const added = heard.tracks.find((t) => t.id === TUNE_TRACK)!;
		// the second section begins at beat 8, half a second a beat
		const plan = planProject({ ...heard, tracks: [added] });
		expect(plan.sources).toHaveLength(1);
		expect(added.clips[0].sectionId).toBe(p.sections[1].id);
		expect(inHeadphones(guided, { ...usual, tune: [[], []] }).tracks).toHaveLength(3);
	});
});

describe('a take with its notes', () => {
	const sung = take(sound.id, 0.5, { id: 'sung', notes: [note(1), note(2)] });
	const q = project([track([clip(4, 4, sung)], { id: 'voice', solo: true, pan: 0.2 })], [sound]);

	it('plays them on the same beats, heard wherever the take is', () => {
		const both = withNotes(q, 'sung', 'both');
		const [voice, notes] = both.tracks;
		expect(notes).toMatchObject({ id: NOTES_TRACK, solo: true });
		expect(notes.clips[0]).toMatchObject({ start: 4, length: 4 });
		// half a second into the sound is its beat 1: the note there is the clip's first
		expect(notes.clips[0].takes[0]).toMatchObject({ from: 0.5, assetId: null, fit: null });
		expect(voice.pan).toBeLessThan(0);
		expect(notes.pan).toBeGreaterThan(0);
	});

	it('or in its place, or not at all', () => {
		expect(gains(withNotes(q, 'sung', 'notes')).voice).toBe(0);
		expect(gains(withNotes(q, 'sung', 'notes'))[NOTES_TRACK]).toBeGreaterThan(0);
		expect(withNotes(q, 'sung', 'sound')).toBe(q);
		expect(withNotes(q, 'gone', 'both')).toBe(q);
	});
});
