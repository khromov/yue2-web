// The place a chord goes to: which one is chosen, and what is done to it from the sheet, the panel
// and the keyboard alike.

import type { ChordSpan, Section } from '../../model';
import { studio } from '../../state/studio.svelte';
import { SAME, type PlacedChord } from '../../theory/spans';
import { desk, hearChord } from './desk.svelte';
import { cleared, halved, moved, nextOpen, placeAt, placesOf, stepOf, stretched } from './row';

export interface Here {
	section: Section;
	/** Which section of the song, and all its places. */
	at: number;
	places: PlacedChord[];
	/** The chosen one. */
	index: number;
	place: PlacedChord;
}

/** The places of a section, an empty bar parted where the chosen place says so. */
export function placesIn(s: Section): PlacedChord[] {
	const { chordPlace } = studio.view;
	const chosen = chordPlace?.sectionId === s.id ? chordPlace : null;
	return placesOf(s.chords, s.bars, studio.project.meter, chosen);
}

/** The chosen place as it is now: the chords may have changed under it since. null: none is. */
export function here(): Here | null {
	const { chordPlace } = studio.view;
	if (!chordPlace) return null;
	const { sections } = studio.project;
	const at = sections.findIndex((s) => s.id === chordPlace.sectionId);
	const section = sections[at];
	if (!section) return null;
	const places = placesIn(section);
	const index = placeAt(places, chordPlace.beat);
	return index < 0 ? null : { section, at, places, index, place: places[index] };
}

export function choose(sectionId: string, place: Pick<PlacedChord, 'start' | 'beats'>) {
	studio.view.selectChord({ sectionId, beat: place.start, beats: place.beats });
	desk.panel = 'chords';
}

/** The place that begins at a beat, once the chords have changed. */
function chooseAt(sectionId: string, beat: number) {
	const section = studio.project.sections.find((s) => s.id === sectionId);
	if (!section) return;
	const places = placesOf(section.chords, section.bars, studio.project.meter);
	const place = places[placeAt(places, beat)];
	if (place) choose(sectionId, place);
}

/** All of a section's chords, and the place at a beat of it chosen. */
export function setRow(sectionId: string, chords: readonly ChordSpan[], beat: number): boolean {
	const changed = studio.edits.setChords(sectionId, chords);
	chooseAt(sectionId, beat);
	return changed;
}

/**
 * Puts a chord on the chosen place and lets it be heard. In an empty one it goes on to the next that
 * is: so a song is filled bar after bar.
 */
export function put(chord: string) {
	const h = here();
	if (!h || !studio.canEdit) return;
	const { section, places, index, place } = h;
	// the song plays it itself when it comes there
	if (chord && !studio.transport.playing && studio.transport.previewing !== chord) hearChord(chord);
	if (place.chord === chord) return;
	studio.edits.setChord(section.id, place.start, place.start + place.beats, chord);
	const open = !place.chord && chord ? nextOpen(places, index) : null;
	choose(section.id, open ?? place);
}

/** Chords typed: the first on a place, the others on those after it. Where to go on. */
export function putAll(section: Section, index: number, chords: readonly string[]) {
	const places = placesIn(section);
	const row = places.map((p, i) => ({
		chord: chords[i - index] ?? p.chord,
		beats: p.beats
	}));
	const next = places[Math.min(places.length - 1, index + chords.length)];
	const same = row.every((s, i) => s.chord === places[i].chord);
	if (!same) studio.edits.setChords(section.id, row);
	const [last] = chords.slice(-1);
	if (last) hearChord(last);
	choose(section.id, next);
}

/** The chosen place in two; the second half is chosen then. */
export function split() {
	const h = here();
	const parts = h && halved(h.places, h.index, studio.project.meter);
	if (!h || !parts || !studio.canEdit) return;
	// two halves of nothing are kept nowhere: the first one is chosen, to be filled
	if (!h.place.chord)
		choose(h.section.id, { start: h.place.start, beats: h.place.beats - parts.beats });
	else {
		studio.edits.setChords(h.section.id, parts.chords);
		choose(h.section.id, { start: parts.beat, beats: parts.beats });
	}
}
export const canSplit = (h: Here): boolean =>
	h.place.beats >= 2 * stepOf(studio.project.meter) - SAME;

export function clear() {
	const h = here();
	if (!h?.place.chord) return;
	const { chords, index } = cleared(h.places, h.index, studio.project.meter);
	const beat = chords.slice(0, index).reduce((sum, c) => sum + c.beats, 0);
	setRow(h.section.id, chords, index === h.index ? h.place.start : beat);
}

/** The chosen place some beats longer, or shorter. */
export function stretch(beats: number) {
	const h = here();
	if (!h) return;
	const end = h.place.start + h.place.beats + beats;
	setRow(h.section.id, stretched(h.places, h.index, end, studio.project.meter), h.place.start);
}

/** The chosen place one further to the left or the right. */
export function shift(by: 1 | -1) {
	const h = here();
	const other = h?.places[h.index + by];
	if (!h || !other) return;
	const to = by > 0 ? h.index + 2 : h.index - 1;
	setRow(
		h.section.id,
		moved(h.places, h.index, to),
		by > 0 ? h.place.start + other.beats : other.start
	);
}
