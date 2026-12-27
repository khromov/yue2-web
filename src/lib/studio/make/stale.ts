// Which clips play music that was made for something else than what the project says now, and what
// has changed. Takes keep a hash of what they were made for (model.ts, hashSection); what it was
// is in the song they come from.

import {
	beatsPerBar,
	isMadeFor,
	secondsPerBeat,
	sectionBeats,
	styleKey,
	type Clip,
	type Note,
	type Project,
	type Section,
	type Song,
	type StemKind,
	type Take,
	type Track
} from '../model';
import { keyOf } from '../theory/keys';
import { cutChords, mergeChords, SAME } from '../theory/spans';
import type { Run } from './jobs';
import { chordRow, hasWords, sungLines } from './request';
import { splitWords } from './sections';
import {
	askedNotes,
	NEAR,
	placeInSong,
	songHead,
	songOf,
	songStarts,
	type PlaceInSong
} from './songs';
import { activeTake, ownStyle } from './takes';
import { cutNotes } from './tunes';

/** What can have changed. unknown: something has, and the song that would tell is gone. */
export const STALE_REASONS = [
	'tempo',
	'meter',
	'key',
	'style',
	'kind',
	'bars',
	'chords',
	'melody',
	'lyrics',
	'unknown'
] as const;
export type StaleReason = (typeof STALE_REASONS)[number];

const sameStyle = (a: string, b: string) => styleKey(a) === styleKey(b);

const sameNotes = (a: readonly Note[], b: readonly Note[]) =>
	a.length === b.length &&
	a.every((n, i) => {
		const m = b[i];
		return (
			n.pitch === m.pitch &&
			Math.abs(n.start - m.start) < NEAR &&
			Math.abs(n.length - m.length) < NEAR
		);
	});

const wordsOf = (sections: readonly Section[]) =>
	sections
		.filter(hasWords)
		.map((s) => sungLines(s.lyrics).join('\n'))
		.join('\n');

/**
 * Their words for `bars` bars from bar `from` on, shared out as splitSection() does it: a copy may have
 * been split, and the song's record knows nothing of that.
 */
function wordsWithin(sections: readonly Section[], from: number, bars: number): string {
	const all = sections.filter(hasWords).map((s) => s.lyrics);
	const end = from + bars;
	const [until] = splitWords(all.join('\n'), end / sections.reduce((n, s) => n + s.bars, 0));
	return sungLines(splitWords(until, from / end)[1]).join('\n');
}

const movedBy = (notes: readonly Note[], beats: number): Note[] =>
	notes.map((n) => ({ ...n, start: n.start + beats }));

/**
 * What differs between a section and what a song has at a place for it. `style` is the line it would
 * be made with now.
 */
export function staleAgainst(
	p: Project,
	song: Song,
	place: PlaceInSong,
	section: Section,
	style: string
): StaleReason[] {
	const out: StaleReason[] = [];
	const head = songHead(song);
	const beats = sectionBeats(section, p.meter);
	const shared = Math.min(beats, place.ends.at(-1)!);
	// one, or its parts where it was split since and what is compared with it was not, being a copy
	const parts = song.sections.slice(
		place.index,
		place.index + 1 + place.ends.filter((end) => end < shared - NEAR).length
	);
	if (head && head.tempo !== Math.round(p.tempo)) out.push('tempo');
	if (head && (head.meter.beats !== p.meter.beats || head.meter.unit !== p.meter.unit))
		out.push('meter');
	// C and Am are one row of notes
	if (head && keyOf(head.key).signature !== keyOf(p.key).signature) out.push('key');
	if (!sameStyle(song.request.style, style)) out.push('style');
	if (parts[0].kind !== section.kind) out.push('kind');
	if (!place.ends.some((end) => Math.abs(end - beats) < NEAR)) out.push('bars');
	// the rest is compared where both have something
	const starts = songStarts(song, p.meter);
	const [before, now] = [
		{
			chords: chordRow(parts, head?.meter ?? p.meter),
			melody: parts.flatMap((s, i) =>
				movedBy(s.melody, starts[place.index + i] - starts[place.index])
			),
			from: place.within
		},
		{ chords: chordRow([section], p.meter), melody: section.melody, from: 0 }
	].map(({ chords, melody, from }) => ({
		chords: mergeChords(cutChords(chords, from, from + shared)).filter((c) => c.beats > NEAR),
		melody: cutNotes(melody, from, from + shared).sort(
			(a, b) => a.start - b.start || a.pitch - b.pitch
		)
	}));
	const sameChords =
		before.chords.length === now.chords.length &&
		before.chords.every(
			(c, i) => c.chord === now.chords[i].chord && Math.abs(c.beats - now.chords[i].beats) < NEAR
		);
	if (!sameChords) out.push('chords');
	const sung = () =>
		cutNotes(
			askedNotes(song, 'vocal'),
			starts[place.index] + place.within,
			starts[place.index] + place.within + shared
		);
	// a guide tune the person has made their own is what was sung all the time
	const adopted = !before.melody.length && now.melody.length > 0 && sameNotes(sung(), now.melody);
	if (!sameNotes(before.melody, now.melody) && !adopted) out.push('melody');
	const words = wordsOf([section]);
	const bar = place.within / beatsPerBar(head?.meter ?? p.meter);
	if (words !== wordsOf(parts) && words !== wordsWithin(parts, bar, section.bars))
		out.push('lyrics');
	return out;
}

/** Whether a change of this sort can be heard in a stem of this kind. */
function concerns(kind: StemKind, reason: StaleReason, sung: boolean): boolean {
	switch (reason) {
		case 'lyrics':
			return kind === 'vocals';
		case 'melody':
			// the tune is the singer's, or an instrument's where nobody sings
			return sung ? kind === 'vocals' : !['vocals', 'drums', 'bass'].includes(kind);
		case 'key':
		case 'chords':
			return kind !== 'drums';
		default:
			return true;
	}
}

/** What has changed for what a clip plays; nothing: it is up to date, or nobody made it for this. */
export function staleReasons(p: Project, track: Track, clip: Clip): StaleReason[] {
	const take = activeTake(clip);
	const section = p.sections.find((s) => s.id === clip.sectionId);
	if (!take || take.madeFor === null || !section) return [];
	const solo = take.origin.type === 'solo';
	const song = songOf(p.songs, take);
	if (isMadeFor(p, section, take.madeFor))
		// the section's hash has the song's words in it, not those of the instrument's own track
		return solo && song && !sameStyle(song.request.style, ownStyle(track, p.style))
			? ['style']
			: [];
	const place = song && placeInSong(song, clip, take, p);
	if (!song || !place) return ['unknown'];
	const sung = hasWords(section) || hasWords(song.sections[place.index]);
	const whole = playsOn(p, track, clip, take);
	const style = solo ? ownStyle(track, p.style) : p.style;
	return staleAgainst(p, song, place, section, style).filter(
		(r) => concerns(track.kind, r, sung) && !(r === 'bars' && whole)
	);
}

/**
 * Whether the next section goes on in the song just where this one stops. So it is with the halves of
 * a copy that was split, which the song's record knows nothing of: neither has the wrong length.
 */
function playsOn(p: Project, track: Track, clip: Clip, take: Take): boolean {
	const index = p.sections.findIndex((s) => s.id === clip.sectionId);
	const next = p.sections[index + 1];
	const left = sectionBeats(p.sections[index], p.meter) - clip.start;
	const end = take.from / secondsPerBeat(p.tempo) + left;
	return track.clips.some((c) => {
		const then = c.sectionId === next?.id ? activeTake(c) : null;
		return (
			then !== null &&
			songOf(p.songs, then) === songOf(p.songs, take) &&
			Math.abs(then.from / secondsPerBeat(p.tempo) - c.start - end) < NEAR
		);
	});
}

export interface StaleClip {
	trackId: string;
	clipId: string;
	sectionId: string;
	reasons: StaleReason[];
}

export function staleClips(p: Project): StaleClip[] {
	return p.tracks.flatMap((track) =>
		track.clips.flatMap((clip) => {
			const reasons = staleReasons(p, track, clip);
			return reasons.length
				? { trackId: track.id, clipId: clip.id, sectionId: clip.sectionId!, reasons }
				: [];
		})
	);
}

export interface SectionState {
	sectionId: string;
	/** Nothing is heard in it. */
	silent: boolean;
	/** Quarter notes at its end that nothing plays, as its clips are shorter. */
	open: number;
	/** Of all its clips. */
	reasons: StaleReason[];
}

/** What there is to do for each section, in order. */
export function sectionStates(p: Project): SectionState[] {
	const stale = staleClips(p);
	return p.sections.map((s) => {
		const playing = p.tracks
			.flatMap((t) => t.clips)
			.filter((c) => c.sectionId === s.id && c.active !== null);
		const found = new Set(stale.filter((c) => c.sectionId === s.id).flatMap((c) => c.reasons));
		const end = Math.max(0, ...playing.map((c) => c.start + c.length));
		const open = s.bars * beatsPerBar(p.meter) - end;
		return {
			sectionId: s.id,
			silent: !playing.length,
			open: open > SAME ? open : 0,
			reasons: STALE_REASONS.filter((r) => found.has(r))
		};
	});
}

/**
 * The sections a new take of the band puts right: those it is missing in, or plays something old in.
 * Where only a stem of the person's own choice is old it would change everything but that.
 */
export function renewable(p: Project, pending: readonly Run[]): Run[] {
	const old = staleClips(p).filter(({ clipId }) => {
		const clip = p.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
		return clip && activeTake(clip)?.origin.type === 'split';
	});
	const helped = sectionStates(p).map(
		(s) => s.silent || s.open > 0 || old.some((c) => c.sectionId === s.sectionId)
	);
	const runs: Run[] = [];
	for (const { first, last } of pending)
		for (let i = first; i <= last; i++) {
			if (!helped[i]) continue;
			const before = runs.at(-1);
			if (before && before.last === i - 1) before.last = i;
			else runs.push({ first: i, last: i });
		}
	return runs;
}

/**
 * The tracks whose stems, chosen by the person, are all that is old in a section; none: nothing is, or
 * a new take of the band puts it right.
 */
export function ownBehind(p: Project, index: number): Track[] {
	const id = p.sections[index]?.id;
	const old = staleClips(p).filter((c) => c.sectionId === id);
	if (!old.length || renewable(p, [{ first: index, last: index }]).length) return [];
	return p.tracks.filter((t) => old.some((c) => c.trackId === t.id));
}
