// The song before it is made: its chords, its bass, a quiet beat and its tunes on the app's own
// instruments, as tracks beside the project's. Only the player gets them; the project never does.

import {
	sectionBeats,
	sectionStarts,
	type Note,
	type Project,
	type Section,
	type Track
} from '../model';
import { activeTake } from '../make/takes';
import type { InstrumentId } from '../audio/instruments';
import { patternNotes } from '../audio/patterns';
import { keyOf } from '../theory/keys';
import { writeDrums, writeLine } from '../theory/lines';
import { SAME } from '../theory/spans';
import { voiceChords } from '../theory/voicing';
import type { GuideMode, StudioSettings } from './settings';

/** Ids of the tracks it adds; their levels are found under them. */
export const GUIDE_TRACKS = ['guide-chords', 'guide-bass', 'guide-drums', 'guide-tune'] as const;
export type GuidePart = (typeof GUIDE_TRACKS)[number];

/** `instrument` null: what the person hears chords on. */
const PARTS: Record<GuidePart, { instrument: InstrumentId | null; level: number; pan: number }> = {
	'guide-chords': { instrument: null, level: -5, pan: -0.12 },
	'guide-bass': { instrument: 'bass', level: -7, pan: 0 },
	'guide-drums': { instrument: 'drums', level: -13, pan: 0 },
	'guide-tune': { instrument: 'lead', level: -9, pan: 0.12 }
};

/** A voice needs something to sing to: only what is no voice and no recording takes the guide's place. */
const leadsTheBand = (t: Track) => t.kind !== 'vocals' && t.kind !== 'recording';

/** Ids of the sections in which the guide plays. */
export function guidedSections(p: Project, mode: GuideMode): Set<string> {
	if (mode === 'off') return new Set();
	if (mode === 'on') return new Set(p.sections.map((s) => s.id));
	return sectionsWithout(p, leadsTheBand);
}

/** Ids of the sections in which nothing plays on these tracks. */
function sectionsWithout(p: Project, these: (t: Track) => boolean): Set<string> {
	const all = new Set(p.sections.map((s) => s.id));
	const starts = sectionStarts(p);
	for (const clip of p.tracks.filter(these).flatMap((t) => t.clips)) {
		if (!activeTake(clip)) continue;
		if (clip.sectionId !== null) all.delete(clip.sectionId);
		else
			p.sections.forEach((s, i) => {
				if (clip.start < starts[i + 1] - SAME && clip.start + clip.length > starts[i] + SAME)
					all.delete(s.id);
			});
	}
	return all;
}

/** What is sung: a voice, or a recording that nobody has called an instrument's. */
const isSinging = (t: Track) =>
	t.kind === 'vocals' || (t.kind === 'recording' && t.on !== 'instrument');

/** Ids of the sections where no singing plays: there the words are read aloud (reader.svelte.ts). */
export const unsungSections = (p: Project): Set<string> =>
	sectionsWithout(p, (t) => isSinging(t) && !t.mute);

/** What of the settings it goes by. */
export type GuideHow = Pick<StudioSettings, 'guide' | 'chords'>;

type Parts = Record<Exclude<GuidePart, 'guide-tune'>, Note[]>;
/** What a section's parts were written for, and the parts: a section is another object once it changed. */
const written = new WeakMap<Section, { how: string; parts: Parts }>();

function partsOf(
	s: Section,
	p: Pick<Project, 'tempo' | 'meter' | 'key'>,
	pattern: GuideHow['chords']['pattern']
): Parts {
	const { meter, tempo } = p;
	const how = JSON.stringify([meter, tempo, p.key, pattern]);
	const known = written.get(s);
	if (known?.how === how) return known.parts;
	const key = keyOf(p.key);
	const voicings = voiceChords(s.chords.map((c) => c.chord));
	const chords = s.chords.map((c, i) => ({ beats: c.beats, pitches: voicings[i]?.notes ?? [] }));
	const some = voicings.some(Boolean);
	const parts: Parts = {
		'guide-chords': patternNotes(chords, pattern, meter, tempo),
		'guide-bass': writeLine('bass', s.chords, { key, meter, density: 'sparse' }),
		// a beat with nothing over it is no song
		'guide-drums': some || s.melody.length ? writeDrums(s.bars, meter, { fill: s.bars > 2 }) : []
	};
	written.set(s, { how, parts });
	return parts;
}

/**
 * The project as the player plays it: with the guide's tracks, where there is something for them.
 * `tunes`: what is sung in each section (tunes.svelte.ts).
 */
export function withGuide(
	p: Project,
	{ guide, chords }: GuideHow,
	tunes: readonly (readonly Note[])[]
): Project {
	const sections = guidedSections(p, guide);
	if (!sections.size) return p;
	const tracks = GUIDE_TRACKS.map((id): Track => {
		const { instrument, level, pan } = PARTS[id];
		const clips = p.sections.flatMap((s, i) => {
			if (!sections.has(s.id)) return [];
			const notes = id === 'guide-tune' ? tunes[i] : partsOf(s, p, chords.pattern)[id];
			if (!notes?.length) return [];
			const take = `${id}-${s.id}`;
			return {
				id: take,
				sectionId: s.id,
				start: 0,
				length: sectionBeats(s, p.meter),
				takes: [
					{
						id: take,
						createdAt: 0,
						origin: { type: 'midi' as const, name: '', instrument: instrument ?? chords.sound },
						assetId: null,
						from: 0,
						fit: null,
						notes: [...notes],
						madeFor: null,
						kept: false
					}
				],
				active: take,
				gain: 0,
				fadeIn: 0,
				fadeOut: 0
			};
		});
		return { id, name: '', kind: 'other', style: '', clips, level, pan, mute: false, solo: false };
	});
	const filled = tracks.filter((t) => t.clips.length);
	return filled.length ? { ...p, tracks: [...p.tracks, ...filled] } : p;
}
