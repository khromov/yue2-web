// What the Song tab remembers while other tabs are looked at: which side of the panel is up, whose
// tune is open. And hearing chords, for every key in the tab that does it.

import type { ChordSpan, Note, Project, Section } from '../../model';
import { studio } from '../../state/studio.svelte';
import { chordNotes } from '../../theory/voicing';
import { rememberWhole, withBars } from './bars';
import { placesOf } from './row';

export type PanelSide = 'chords' | 'progressions';

class Desk {
	panel = $state<PanelSide>('progressions');
	/** The section whose tune is open to be edited. */
	tuneOf = $state<string | null>(null);
	/** Of the chords in a form's sections. */
	formSeed = $state(0);
}

export const desk = new Desk();

/** Another length for a section; the bars that were cut off come back with their chords and tune. */
export function setBars(section: Section, bars: number) {
	const { id } = section;
	const whole = rememberWhole(section, studio.project.meter);
	studio.edit('section.bars', (p) => withBars(p, id, bars, whole), `bars ${id}`);
}

// ------------------------------------------------------------------------------------ hearing

/** One chord. */
export function hearChord(chord: string, name = chord) {
	void studio.transport.previewChord(chord, name);
}

/** Some chords in the song's tempo; the same name again stops them. */
export function hearChords(chords: readonly ChordSpan[], name: string) {
	void studio.transport.previewChords(chords, name);
}

/** Previews that go over a stretch of the song, by what the transport calls them. */
const SONG = 'chords of the song';
const chordsOf = (sectionId: string) => `chords of ${sectionId}`;
const tuneOf = (sectionId: string) => `tune of ${sectionId}`;

/** A section's chords, or the whole song's; again: silence. */
export function hearSection(id: string) {
	const p = studio.project;
	const s = p.sections.find((s) => s.id === id);
	if (s) hearChords(placesOf(s.chords, s.bars, p.meter), chordsOf(id));
}
export function hearSong() {
	const { sections, meter } = studio.project;
	hearChords(
		sections.flatMap((s) => placesOf(s.chords, s.bars, meter)),
		SONG
	);
}

/** A section's tune over its chords, on a piano. */
export function hearTune(s: Section, tune: readonly Note[]) {
	const chords = chordNotes(placesOf(s.chords, s.bars, studio.project.meter));
	const all = [
		...chords.map((n) => ({ ...n, velocity: 0.34 })),
		...tune.map((n) => ({ ...n, velocity: 0.85 }))
	];
	void studio.transport.previewNotes(
		all.sort((a, b) => a.start - b.start),
		tuneOf(s.id),
		{ instrument: 'piano' }
	);
}

export const hearsSection = (id: string) => studio.transport.previewing === chordsOf(id);
export const hearsTune = (id: string) => studio.transport.previewing === tuneOf(id);
export const hearsSong = () => studio.transport.previewing === SONG;
/** Whether something is under way that has a place on the sheet. */
export const isHeard = (): boolean =>
	studio.transport.playing || / of /.test(studio.transport.previewing ?? '');

/**
 * Where on the song's beats is heard what plays: the song itself, or chords. null: nothing does. Not
 * reactive: for what is drawn every frame.
 */
export function heardBeat(p: Pick<Project, 'sections'>, starts: readonly number[]): number | null {
	const { transport } = studio;
	if (transport.playing) return transport.state === 'playing' ? transport.beat : null;
	const { previewing, previewBeat } = transport;
	if (previewBeat === null || previewing === null) return null;
	if (previewing === SONG) return previewBeat;
	const i = p.sections.findIndex((s) => [chordsOf(s.id), tuneOf(s.id)].includes(previewing));
	// the last chord rings on after its section
	return i >= 0 && previewBeat < starts[i + 1] - starts[i] ? starts[i] + previewBeat : null;
}
