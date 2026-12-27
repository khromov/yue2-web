// What a singer is given where the person has written no tune: a guide (theory/tune.ts), as without
// one the words are often not sung at all. Nobody wrote it, so the project doesn't have it and the
// song's record of its sections says so too; the score the song was asked with does, and from there
// it can be shown, kept for another take, or made the person's own.

import {
	sectionBeats,
	type Meter,
	type Note,
	type Project,
	type Section,
	type Song
} from '../model';
import { cutChords, mergeChords } from '../theory/spans';
import { guideTunes } from '../theory/tune';
import { chordRow, hasWords, sungLines } from './request';
import { askedNotes, NEAR, placeInSong, songOf, songStarts } from './songs';
import { activeTake } from './takes';

/**
 * What sung sections without a tune of their own are made with.
 *   new    a tune for each take
 *   same   the tune of what is heard there now, as far as the words and chords are still those; new
 *          where nothing is sung yet
 *   none   rests: the model finds a tune, or leaves the words out
 */
export type TuneChoice = 'new' | 'same' | 'none';

/** Whether a section is sung and has no tune to sing it to. */
export const needsTune = (s: Section): boolean => hasWords(s) && !s.melody.length;

/** The notes of a row from one beat to another, counted from the first. One that is held is cut. */
export function cutNotes(notes: readonly Note[], from: number, to: number): Note[] {
	return notes.flatMap((n) => {
		if (n.start < from - NEAR || n.start >= to - NEAR) return [];
		return { ...n, start: n.start - from, length: Math.min(n.length, to - n.start) };
	});
}

/** What a song's score has its singer sing in each of its sections. */
export function songTunes(song: Song, otherwise: Meter): Note[][] {
	const starts = songStarts(song, otherwise);
	const notes = askedNotes(song, 'vocal');
	return song.sections.map((_, i) => cutNotes(notes, starts[i], starts[i + 1]));
}

export interface HeardTune {
	notes: Note[];
	songId: string;
	/** The section as the song was made for it. */
	section: Section;
}

/**
 * The tune the voice that plays in a section was given; where no voice plays, that of the newest
 * song of the band that has the section. null: there is none, or it was left to the model.
 */
export function heardTune(p: Project, sectionId: string): HeardTune | null {
	const section = p.sections.find((s) => s.id === sectionId);
	if (!section) return null;
	const beats = sectionBeats(section, p.meter);
	const given = (song: Song, index: number, at: number): HeardTune | null => {
		// takes count in seconds: what a section is off its bar line is rounding
		const from = Math.round(at * 8) / 8;
		const notes = cutNotes(askedNotes(song, 'vocal'), from, from + beats);
		return notes.length ? { notes, songId: song.id, section: song.sections[index] } : null;
	};
	for (const track of p.tracks) {
		if (track.kind !== 'vocals') continue;
		for (const clip of track.clips) {
			const take = clip.sectionId === sectionId ? activeTake(clip) : null;
			const song = take && songOf(p.songs, take);
			const place = song && placeInSong(song, clip, take, p);
			if (place)
				return given(song, place.index, songStarts(song, p.meter)[place.index] + place.within);
		}
	}
	const song = p.songs.findLast(
		(s) => s.kind === 'band' && s.sections.some((x) => x.id === sectionId)
	);
	if (!song) return null;
	const index = song.sections.findIndex((s) => s.id === sectionId);
	return given(song, index, songStarts(song, p.meter)[index]);
}

/** Whether a section still has the words, the bars and the chords a tune was written for. */
function stillFor(p: Project, now: Section, was: Section): boolean {
	const [a, b] = [now, was].map((s) =>
		JSON.stringify([
			s.bars,
			sungLines(s.lyrics),
			mergeChords(cutChords(chordRow([s], p.meter), 0, sectionBeats(s, p.meter)))
		])
	);
	return a === b;
}

/**
 * A guide tune for each of the project's sections that needs one, [] for the others. All sections are
 * looked at, whichever of them are to be made: they share a tune, a singer and a language.
 */
export function tunesFor(p: Project, choice: TuneChoice, seed: number): Note[][] {
	if (choice === 'none') return p.sections.map(() => []);
	if (choice === 'new') return guideTunes(p, seed);
	const heard = p.sections.map((s) => (needsTune(s) ? heardTune(p, s.id) : null));
	const kept = heard.map((h, i) => (h && stillFor(p, p.sections[i], h.section) ? h.notes : null));
	// What was sung to other words shows the new ones how it goes: a section before them all
	const models = heard.flatMap((h, i) => (h && !kept[i] ? { ...h.section, melody: h.notes } : []));
	const sections = p.sections.map((s, i) => (kept[i] ? { ...s, melody: kept[i] } : s));
	const guides = guideTunes({ ...p, sections: [...models, ...sections] }, seed);
	return p.sections.map((_, i) => kept[i] ?? guides[models.length + i]);
}

/** A section with a guide tune for the score, if it needs one. */
export const withTune = (s: Section, guide: readonly Note[] | undefined): Section =>
	guide?.length && needsTune(s) ? { ...s, melody: [...guide] } : s;
