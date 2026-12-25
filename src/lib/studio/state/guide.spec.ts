import { expect, it } from 'vitest';
import type { Note, Project } from '../model';
import { asset, clip, take, track } from '../audio/test-project';
import { planProject } from '../audio/plan';
import { frozen } from '../make/test-tools';
import { GUIDE_TRACKS, guidedSections, withGuide } from './guide';
import { defaultStudioSettings, type GuideMode } from './settings';
import { starterProject } from './starter';

const p = frozen(starterProject());
const ids = p.sections.map((s) => s.id);
const usual = defaultStudioSettings();
const heardWith = (q: Project, guide: GuideMode = 'auto', tunes: Note[][] = []) =>
	withGuide(q, { ...usual, guide }, tunes);

/** The song with a sound on some sections, on a track of a kind. */
function playing(kind: 'bass' | 'vocals', sectionIds: string[], over = {}): Project {
	const sound = asset([new Float32Array(100)]);
	const clips = sectionIds.map((sectionId) => clip(0, 4, take(sound.id), { sectionId, ...over }));
	return { ...p, assets: [sound], tracks: [track(clips, { kind })] };
}

it('plays the chords, a bass and a beat where nothing is made yet', () => {
	expect([...guidedSections(p, 'auto')]).toEqual(ids);
	const heard = heardWith(p, 'auto');
	expect(heard.tracks.map((t) => t.id)).toEqual(GUIDE_TRACKS.slice(0, 3));
	expect(heard.tracks[0].clips.map((c) => c.sectionId)).toEqual(ids);
	const plan = planProject(heard);
	expect(plan.sources.length).toBe(3 * ids.length);
	expect(plan.missing).toEqual([]);
});

it('gives way to a band, section by section, and not to a voice', () => {
	expect([...guidedSections(playing('bass', [ids[1]]), 'auto')]).toEqual(
		ids.filter((id) => id !== ids[1])
	);
	expect([...guidedSections(playing('vocals', ids), 'auto')]).toEqual(ids);
	// a clip that is silent is no band
	expect(guidedSections(playing('bass', ids, { active: null }), 'auto').size).toBe(ids.length);
	// one that stands by itself covers what it lies over: bars 3 to 6 of 4 + 8
	const free = playing('bass', [ids[0]], { sectionId: null, start: 12, length: 8 });
	expect([...guidedSections(free, 'auto')]).toEqual(ids.slice(2));
});

it('plays everywhere, or nowhere, when it is told to', () => {
	const made = playing('bass', ids);
	expect(heardWith(made, 'auto')).toBe(made);
	expect(heardWith(made, 'off')).toBe(made);
	expect(heardWith(made, 'on').tracks.length).toBe(4);
	expect(heardWith(p, 'off')).toBe(p);
});

it('plays a section’s tune, and nothing at all in a section without chords', () => {
	const tune = [{ start: 0, length: 1, pitch: 69, velocity: 0.8 }];
	const sections = p.sections.map((s, i) => ({
		...s,
		chords: i === 0 ? [{ chord: '', beats: 16 }] : s.chords
	}));
	const heard = heardWith({ ...p, sections }, 'auto', [[], tune]);
	const of = (id: string) => heard.tracks.find((t) => t.id === id)!.clips.map((c) => c.sectionId);
	expect(of('guide-tune')).toEqual([ids[1]]);
	expect(of('guide-chords')).toEqual(ids.slice(1));
	expect(of('guide-drums')).toEqual(ids.slice(1));
});

it('writes a section’s parts once, and again when the key or the tempo is another', () => {
	const notes = (q: Project) => heardWith(q).tracks[1].clips[1].takes[0].notes;
	const before = notes(p);
	expect(notes({ ...p, name: 'x' })).toEqual(before);
	expect(notes({ ...p, tempo: 90 })).not.toBe(before);
});

it('plays the chords as the person hears them everywhere else', () => {
	const chords = { sound: 'guitar', pattern: 'arpeggio' } as const;
	const [track] = withGuide(p, { guide: 'auto', chords }, []).tracks;
	expect(track.clips[0].takes[0].origin).toMatchObject({ instrument: 'guitar' });
	const [block] = heardWith(p).tracks;
	expect(track.clips[0].takes[0].notes).not.toEqual(block.clips[0].takes[0].notes);
});
