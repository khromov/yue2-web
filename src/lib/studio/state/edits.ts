// Edits of a project that the recipes' files (make/sections.ts, make/takes.ts) don't have: the
// song's own fields, chords in a section, another key for all of it, tracks and their faders,
// clips moved, cut and trimmed. Each takes a project and gives another, the same one when there is
// nothing to change; editing.ts records them for undo.

import {
	clipStart,
	newId,
	secondsPerBeat,
	sectionBeats,
	sectionStarts,
	type Clip,
	type Fit,
	type Note,
	type Project,
	type Section,
	type Strength,
	type TagStrength,
	type Take,
	type Track
} from '../model';
import type { Run } from '../make/jobs';
import { activeTake, correctFit, refill, takeBeats } from '../make/takes';
import { tagKey, withStyle, type TagWeight } from '../make/strong-tags';
import { beatOfTake, fitAt, songOf } from '../make/songs';
import { nudge } from '../audio/recording';
import { laterPart, refitNotes } from '../audio/take-notes';
import { keyOf, relativeKey, transposeChord, type Key } from '../theory/keys';
import { mod, noteClass } from '../theory/notes';
import { applyProgression, type Progression } from '../theory/progressions';
import { fitChords, SAME, setChord } from '../theory/spans';
import { clampTo, STRENGTH_RANGE } from './settings';

/** dB of a track's fader and of the master's; the lowest is silence. */
export const LEVEL_RANGE = [-60, 6] as const;
/** dB of a clip. */
export const GAIN_RANGE = [-24, 12] as const;
/** The shortest a clip is cut to, quarter notes. */
export const SHORTEST = 0.25;

// ------------------------------------------------------------------------------------ finding

export interface FoundClip {
	track: Track;
	clip: Clip;
}

export function findClip(p: Project, clipId: string): FoundClip | null {
	for (const track of p.tracks) {
		const clip = track.clips.find((c) => c.id === clipId);
		if (clip) return { track, clip };
	}
	return null;
}

export function findTake(p: Project, takeId: string): (FoundClip & { take: Take }) | null {
	for (const track of p.tracks)
		for (const clip of track.clips) {
			const take = clip.takes.find((t) => t.id === takeId);
			if (take) return { track, clip, take };
		}
	return null;
}

/** Index of the section a beat lies in; the last one's for beats past the end, -1 without any. */
export function sectionAt(p: Pick<Project, 'sections' | 'meter'>, beat: number): number {
	const starts = sectionStarts(p).slice(0, -1);
	return starts.length
		? Math.max(
				0,
				starts.findLastIndex((s) => s <= beat + SAME)
			)
		: -1;
}

/**
 * A sound's length in quarter notes, on the beat when it is as good as there: a loop of four bars is
 * never quite as long as they are, by a sample or by its tempo as it was measured, and would stick out
 * of its section by that.
 */
export function wholeBeats(length: number): number {
	const beats = Math.round(length);
	return beats > 0 && Math.abs(length - beats) < 0.02 ? beats : length;
}

/** Where a stretch of the song is kept: with the section it lies in whole, else by itself. */
export function anchor(
	p: Pick<Project, 'sections' | 'meter'>,
	at: number,
	length: number
): Pick<Clip, 'sectionId' | 'start'> {
	const starts = sectionStarts(p);
	const i = sectionAt(p, at);
	return i >= 0 && at + length <= starts[i + 1] + SAME
		? { sectionId: p.sections[i].id, start: Math.max(0, at - starts[i]) }
		: { sectionId: null, start: at };
}

/**
 * Where a clip is kept once only its ends are others: with its own section as long as it is heard in
 * it, also where it reaches over the next one. The person has made it longer, not taken it away from
 * its section, which it still moves with.
 */
function sameAnchor(
	p: Pick<Project, 'sections' | 'meter'>,
	clip: Clip,
	at: number,
	length: number
): Pick<Clip, 'sectionId' | 'start'> {
	const i = p.sections.findIndex((s) => s.id === clip.sectionId);
	const [from, to] = sectionStarts(p).slice(i, i + 2);
	return i >= 0 && at < to - SAME && at + length > from + SAME
		? { sectionId: clip.sectionId, start: at - from }
		: anchor(p, at, length);
}

// ------------------------------------------------------------------------------------ changing

const changeSection = (p: Project, id: string, change: (s: Section) => Section): Project => {
	const sections = p.sections.map((s) => (s.id === id ? change(s) : s));
	return sections.some((s, i) => s !== p.sections[i]) ? { ...p, sections } : p;
};

const changeTrack = (p: Project, id: string, change: (t: Track) => Track): Project => {
	const tracks = p.tracks.map((t) => (t.id === id ? change(t) : t));
	return tracks.some((t, i) => t !== p.tracks[i]) ? { ...p, tracks } : p;
};

/** `change` gives the clips in this one's place: none, itself, or several. */
export const changeClip = (p: Project, id: string, change: (c: Clip) => Clip[]): Project => {
	const track = findClip(p, id)?.track;
	return track
		? changeTrack(p, track.id, (t) => ({
				...t,
				clips: t.clips.flatMap((c) => (c.id === id ? change(c) : [c]))
			}))
		: p;
};

/** An object with some fields set; the same one when they were so already. */
function set<T extends object>(o: T, fields: Partial<T>): T {
	const differs = (Object.keys(fields) as (keyof T)[]).some((k) => o[k] !== fields[k]);
	return differs ? { ...o, ...fields } : o;
}

// ------------------------------------------------------------------------------------ the song

export const setSong = (
	p: Project,
	fields: Partial<Pick<Project, 'name' | 'masterLevel'>>
): Project =>
	set(p, {
		...fields,
		...(fields.masterLevel !== undefined && {
			masterLevel: clampTo(fields.masterLevel, LEVEL_RANGE)
		})
	});

/**
 * Another style line. A tag that leaves it takes its strength along; `before` are the strengths of
 * tags that were in it a moment ago, for one that is back.
 */
export const setStyle = (
	p: Project,
	style: string,
	before: readonly TagStrength[] = []
): Project => (p.style === style ? p : withStyle(p, style, [...(p.strongTags ?? []), ...before]));

/**
 * How much more a tag of the style line shall be heard. A tag that isn't in it, or one more than
 * there may be, changes nothing.
 */
export function setTagStrength(p: Project, name: string, weight: TagWeight): Project {
	const tag = tagKey(name);
	const was = p.strongTags ?? [];
	const at = was.findIndex((s) => s.tag === tag);
	if ((was[at]?.weight ?? 0) === weight) return p;
	const next =
		weight === 0
			? was.filter((s) => s.tag !== tag)
			: at < 0
				? [...was, { tag, weight }]
				: was.with(at, { tag, weight });
	const q = withStyle(p, p.style, next);
	return (q.strongTags?.length ?? 0) === next.length ? q : p;
}

export const withinDials = ({ style, lyrics }: Strength): Strength => ({
	style: clampTo(style, STRENGTH_RANGE.style),
	lyrics: clampTo(lyrics, STRENGTH_RANGE.lyrics)
});

const sameStrength = (a: Strength | null, b: Strength | null) =>
	a === b || (!!a && !!b && a.style === b.style && a.lyrics === b.lyrics);

export function setSongStrength(p: Project, strength: Strength): Project {
	const next = withinDials(strength);
	return sameStrength(p.strength, next) ? p : { ...p, strength: next };
}

/** Another name for the same notes: the chords stay. To move the song itself: transposeSong(). */
export const setKey = (p: Project, key: string): Project => set(p, { key: keyOf(key).name });

/**
 * Semitones from one key's notes to another's, the short way; half an octave goes up from the lower
 * tonic and down from the higher, so that there and back is where it was. A minor key is reached
 * from a major one by way of its relative: going from C to Am moves nothing.
 */
export function semitonesTo(from: Key, to: Key): number {
	const like = from.mode === to.mode ? to : relativeKey(to);
	const [a, b] = [noteClass(from.tonic)!, noteClass(like.tonic)!];
	const up = mod(b - a, 12);
	return up > 6 || (up === 6 && a > b) ? up - 12 : up;
}

/**
 * The whole song in another key: its chords, its tunes, and the notes the app's own instruments play.
 * What the model made or somebody recorded stays as it sounds, and is out of date then (stale.ts).
 */
export function transposeSong(p: Project, name: string): Project {
	const [from, to] = [keyOf(p.key), keyOf(name)];
	if (from.name === to.name) return p;
	const by = semitonesTo(from, to);
	if (by === 0 && from.mode !== to.mode) return { ...p, key: to.name };
	const target = from.mode === to.mode ? to : relativeKey(to);
	const moved = (notes: Note[]) => notes.map((n) => ({ ...n, pitch: n.pitch + by }));
	const isTune = (t: Take, track: Track) =>
		t.origin.type === 'midi' && t.origin.instrument !== 'drums' && track.kind !== 'drums';
	return {
		...p,
		key: to.name,
		sections: p.sections.map((s) => ({
			...s,
			chords: s.chords.map((c) => ({ ...c, chord: transposeChord(c.chord, from, target) })),
			melody: moved(s.melody)
		})),
		tracks: p.tracks.map((track) =>
			track.clips.some((c) => c.takes.some((t) => isTune(t, track)))
				? {
						...track,
						clips: track.clips.map((c) => ({
							...c,
							takes: c.takes.map((t) => (isTune(t, track) ? { ...t, notes: moved(t.notes) } : t))
						}))
					}
				: track
		)
	};
}

// ------------------------------------------------------------------------------------ sections

export const setSection = (
	p: Project,
	id: string,
	fields: Partial<Pick<Section, 'kind' | 'lyrics'>>
): Project => changeSection(p, id, (s) => set<Section>(s, fields));

/** null: the song's own again. */
export const setSectionStrength = (p: Project, id: string, strength: Strength | null): Project => {
	const next = strength && withinDials(strength);
	return changeSection(p, id, (s) =>
		sameStrength(s.strength, next) ? s : { ...s, strength: next }
	);
};

/** The same for each section of a run. */
export const setRunStrength = (p: Project, run: Run, strength: Strength | null): Project =>
	p.sections
		.slice(run.first, run.last + 1)
		.reduce((q, s) => setSectionStrength(q, s.id, strength), p);

/** The section's tune, or none; what lies outside its bars is left out. */
export const setMelody = (p: Project, id: string, notes: readonly Note[]): Project =>
	changeSection(p, id, (s) => ({ ...s, melody: notesWithin(notes, 0, sectionBeats(s, p.meter)) }));

/** All chords of a section; cut or played over again to its length. */
export const setSectionChords = (
	p: Project,
	id: string,
	chords: readonly { chord: string; beats: number }[]
): Project =>
	changeSection(p, id, (s) => ({ ...s, chords: fitChords(chords, sectionBeats(s, p.meter)) }));

/** One chord on beats [from, to) of a section; '' is none. */
export const setChordAt = (
	p: Project,
	id: string,
	from: number,
	to: number,
	chord: string
): Project =>
	changeSection(p, id, (s) => {
		const end = Math.min(to, sectionBeats(s, p.meter));
		const start = Math.max(0, from);
		if (end - start <= SAME) return s;
		const chords = setChord(s.chords, start, end, chord).filter((c) => c.beats > SAME);
		return { ...s, chords };
	});

export const useProgression = (p: Project, id: string, progression: Progression): Project =>
	changeSection(p, id, (s) => ({
		...s,
		chords: applyProgression(progression, keyOf(p.key), s.bars, p.meter)
	}));

/** Notes that begin in [from, to), counted from `from`, none held past `to`. */
export function notesWithin(notes: readonly Note[], from: number, to: number): Note[] {
	return notes
		.filter((n) => n.start >= from - SAME && n.start < to - SAME)
		.map((n) => {
			const start = Math.max(0, n.start - from);
			return { ...n, start, length: Math.min(n.length, to - from - start) };
		});
}

// ------------------------------------------------------------------------------------ tracks

export type TrackFields = Partial<
	Pick<Track, 'name' | 'on' | 'style' | 'level' | 'pan' | 'mute' | 'solo'>
>;

export const setTrack = (p: Project, id: string, fields: TrackFields): Project =>
	changeTrack(p, id, (t) =>
		set(t, {
			...fields,
			...(fields.level !== undefined && { level: clampTo(fields.level, LEVEL_RANGE) }),
			...(fields.pan !== undefined && { pan: clampTo(fields.pan, [-1, 1]) })
		})
	);

export function removeTrack(p: Project, id: string): Project {
	const tracks = p.tracks.filter((t) => t.id !== id);
	return tracks.length === p.tracks.length ? p : { ...p, tracks };
}

/** `to`: its index once it is there. */
export function moveTrack(p: Project, id: string, to: number): Project {
	const track = p.tracks.find((t) => t.id === id);
	if (!track) return p;
	const rest = p.tracks.filter((t) => t !== track);
	const at = Math.round(clampTo(to, [0, rest.length]));
	return p.tracks[at] === track
		? p
		: { ...p, tracks: [...rest.slice(0, at), track, ...rest.slice(at)] };
}

// ------------------------------------------------------------------------------------ clips

export type ClipFields = Partial<Pick<Clip, 'gain' | 'fadeIn' | 'fadeOut'>>;

export const setClip = (p: Project, id: string, fields: ClipFields): Project =>
	changeClip(p, id, (c) => [
		set(c, {
			...fields,
			...(fields.gain !== undefined && { gain: clampTo(fields.gain, GAIN_RANGE) }),
			...(fields.fadeIn !== undefined && { fadeIn: Math.max(0, fields.fadeIn) }),
			...(fields.fadeOut !== undefined && { fadeOut: Math.max(0, fields.fadeOut) })
		})
	]);

export const removeClip = (p: Project, id: string): Project => changeClip(p, id, () => []);

/** A clip at another beat of the song, and on another track if one is named. */
export function moveClip(p: Project, id: string, at: number, trackId?: string): Project {
	const found = findClip(p, id);
	if (!found) return p;
	const { clip, track } = found;
	const to = p.tracks.find((t) => t.id === trackId) ?? track;
	const start = Math.max(0, at);
	if (to === track && clipStart(p, clip) === start) return p;
	const moved = { ...clip, ...anchor(p, start, clip.length) };
	if (to === track) return changeClip(p, id, () => [moved]);
	return changeTrack(removeClip(p, id), to.id, (t) => ({ ...t, clips: [...t.clips, moved] }));
}

/** A clip once more, with all its takes, at a beat of the song and on its own or another track. */
export function copyClip(
	p: Project,
	id: string,
	at: number,
	{ trackId, copy = newId() }: { trackId?: string; copy?: string } = {}
): Project {
	const found = findClip(p, id);
	if (!found || clipStart(p, found.clip) === null) return p;
	const { clip } = found;
	const to = p.tracks.find((t) => t.id === trackId) ?? found.track;
	const takes = clip.takes.map((t) => ({ ...t, id: newId() }));
	const active = takes[clip.takes.findIndex((t) => t.id === clip.active)]?.id ?? null;
	const next = { ...clip, ...anchor(p, Math.max(0, at), clip.length), id: copy, takes, active };
	return changeTrack(p, to.id, (t) => ({ ...t, clips: [...t.clips, next] }));
}

/** Its takes from a later (above 0) or an earlier beat of theirs on. */
const startLater = (takes: readonly Take[], beats: number, tempo: number): Take[] =>
	takes.map((t) => ({ ...t, from: t.from + beats * secondsPerBeat(tempo) }));

/**
 * A clip from one beat of the song to another, its sound staying where it is. More than its takes
 * have is silence.
 */
export function trimClip(p: Project, id: string, from: number, to: number): Project {
	const clip = findClip(p, id)?.clip;
	const was = clip && clipStart(p, clip);
	if (!clip || was === null || was === undefined) return p;
	const start = Math.max(0, from);
	const length = to - start;
	if (length < SHORTEST - SAME || (start === was && length === clip.length)) return p;
	return changeClip(p, id, () => [
		{
			...clip,
			...sameAnchor(p, clip, start, length),
			length,
			takes: start === was ? clip.takes : startLater(clip.takes, start - was, p.tempo)
		}
	]);
}

/**
 * A clip in two at a beat of the song. Nothing sounds different, but that a MIDI note held over the
 * cut is struck again.
 */
export function splitClip(p: Project, id: string, at: number): Project {
	const clip = findClip(p, id)?.clip;
	const start = clip && clipStart(p, clip);
	if (!clip || start === null || start === undefined) return p;
	const first = at - start;
	if (first < SHORTEST - SAME || clip.length - first < SHORTEST - SAME) return p;
	return changeClip(p, id, () => {
		const later = (t: Take) => laterPart(t, first, clip.length, p.tempo);
		const takes = clip.takes.map((t) => ({ ...later(t), id: newId() }));
		const active = clip.takes.findIndex((t) => t.id === clip.active);
		return [
			{ ...clip, ...anchor(p, start, first), length: first, fadeOut: 0 },
			{
				...clip,
				id: newId(),
				...anchor(p, at, clip.length - first),
				length: clip.length - first,
				fadeIn: 0,
				takes,
				active: takes[active]?.id ?? null
			}
		];
	});
}

/** A clip over several sections as one for each, so that each moves with its own. */
export function cutAtSections(p: Project, id: string): Project {
	const clip = findClip(p, id)?.clip;
	const start = clip && clipStart(p, clip);
	if (!clip || start === null || start === undefined) return p;
	const lines = sectionStarts(p).filter(
		(s) => s >= start + SHORTEST - SAME && s <= start + clip.length - SHORTEST + SAME
	);
	// from the end, so that what is still to be cut keeps its id
	return lines.reduceRight((q, line) => splitClip(q, id, line), p);
}

// ------------------------------------------------------------------------------------ takes

const changeTake = (p: Project, takeId: string, change: (t: Take) => Take): Project => {
	const found = findTake(p, takeId);
	if (!found) return p;
	const next = change(found.take);
	return next === found.take
		? p
		: changeClip(p, found.clip.id, (c) => [
				{ ...c, takes: c.takes.map((t) => (t === found.take ? next : t)) }
			]);
};

export const keepTake = (p: Project, takeId: string, kept: boolean): Project =>
	changeTake(p, takeId, (t) => set(t, { kept }));

/** The one that plays gives way to the one before it; a clip without takes goes. */
export function removeTake(p: Project, takeId: string): Project {
	const found = findTake(p, takeId);
	if (!found) return p;
	const { clip } = found;
	const at = clip.takes.findIndex((t) => t.id === takeId);
	const takes = clip.takes.filter((t) => t.id !== takeId);
	if (!takes.length) return removeClip(p, clip.id);
	const active = clip.active === takeId ? takes[Math.max(0, at - 1)].id : clip.active;
	return changeClip(p, clip.id, () => [{ ...clip, takes, active }]);
}

/**
 * The song of the model's a take was made from, a beat of it that the take keeps time with, and where
 * the song's beats are around that; null: it was brought in or recorded.
 */
function placeInItsSong(p: Project, takeId: string) {
	const take = findTake(p, takeId)?.take;
	const song = take && songOf(p.songs, take);
	if (!song) return null;
	const beat = beatOfTake(song, take, p.tempo);
	return { take, song, beat, fit: fitAt(song, beat) };
}

/**
 * A take heard later (above 0) or earlier, seconds: a recording's delay put right by ear. What the
 * model made goes by where its song's beats are: all that was cut from that song moves along, as it
 * is one performance, but for a start that was made again and keeps a time of its own.
 */
export function nudgeTake(p: Project, takeId: string, seconds: number): Project {
	if (!seconds) return p;
	const place = placeInItsSong(p, takeId);
	if (!place) return changeTake(p, takeId, (t) => nudge(t, seconds));
	const { song, beat, fit } = place;
	// a fit counts in the sound as it was made, which goes by faster or slower than the song
	const offset = fit.offset - seconds * fit.rate;
	return correctFit(p, song.id, { offset, rate: fit.rate }, beat);
}

/**
 * What the model made played so many times faster, for where its beat was not found and it is in time
 * at the start of a clip and not at the end: the clip's start stays where it is. All that was cut from
 * its song goes along.
 */
export function speedTake(p: Project, takeId: string, faster: number): Project {
	const place = placeInItsSong(p, takeId);
	if (!place || faster === 1) return p;
	const { take, song, beat, fit } = place;
	const rate = fit.rate * faster;
	const offset = fit.offset + take.from * (fit.rate - rate);
	return correctFit(p, song.id, { offset, rate }, beat);
}

export const setNotes = (p: Project, takeId: string, notes: Note[]): Project =>
	changeTake(p, takeId, (t) => ({ ...t, notes }));

export const setInstrument = (p: Project, takeId: string, instrument: string): Project =>
	changeTake(p, takeId, (t) =>
		t.origin.type === 'midi' && t.origin.instrument !== instrument
			? { ...t, origin: { ...t.origin, instrument } }
			: t
	);

/**
 * Where the beats of an imported or recorded sound are, for every take of it. null: it plays as it
 * is. A clip that had all of its sound has all of it at the new speed too. What the model made has its
 * song's own: make/takes.ts, correctFit().
 */
export function fitSound(p: Project, assetId: string, fit: Fit | null): Project {
	const own = (t: Take) =>
		t.assetId === assetId && (t.origin.type === 'import' || t.origin.type === 'recording');
	const refitted = (t: Take): Take => {
		// what was heard at the clip's start stays there
		const heard = t.fit ? t.fit.offset + t.from * t.fit.rate : t.from;
		const from = fit ? (heard - fit.offset) / fit.rate : heard;
		return { ...t, fit, from, notes: refitNotes(t.notes, t.fit, fit, p.tempo) };
	};
	const changed = (c: Clip): Clip => ({
		...c,
		takes: c.takes.map((t) => (own(t) ? refitted(t) : t))
	});
	return p.tracks
		.flatMap((t) => t.clips)
		.filter((c) => c.takes.some(own))
		.reduce((q, c) => changeClip(q, c.id, () => [resized(q, c, changed(c))]), p);
}

/** A clip after its take came to have more or less for it. */
function resized(p: Project, before: Clip, after: Clip): Clip {
	const [was, now] = [activeTake(before), activeTake(after)];
	const at = clipStart(p, before);
	if (!was || !now || at === null) return after;
	const has = (c: Clip, t: Take) => wholeBeats(takeBeats(p, c, t));
	const length = refill(before.length, has(before, was), has(after, now));
	return Math.abs(length - before.length) < SAME
		? after
		: { ...after, ...sameAnchor(p, after, at, length), length };
}

/** The take's clip begins with the first beat of its sound, and has all of it if it had. */
export function startAtBeat(p: Project, takeId: string): Project {
	const clip = findTake(p, takeId)?.clip;
	if (!clip) return p;
	const takes = clip.takes.map((t) => (t.id === takeId ? set(t, { from: 0 }) : t));
	return changeClip(p, clip.id, (c) => [resized(p, c, { ...c, takes })]);
}

// ------------------------------------------------------------------------------------ songs

/** Whether any take, playing or not, was made from a song. */
export const isPlaced = (p: Project, songId: string): boolean =>
	p.tracks.some((t) =>
		t.clips.some((c) =>
			c.takes.some(
				({ origin: o }) => (o.type === 'split' || o.type === 'solo') && o.songId === songId
			)
		)
	);

/** Songs no take plays, which only take up room: ones never split, or whose takes were all deleted. */
export const looseSongs = (p: Project) => p.songs.filter((s) => !isPlaced(p, s.id));

/** Forgets a song and everything made from it. */
export function removeSong(p: Project, songId: string): Project {
	if (!p.songs.some((s) => s.id === songId)) return p;
	const own = p.tracks
		.flatMap((t) => t.clips)
		.flatMap((c) => c.takes)
		.filter((t) => songOf(p.songs, t)?.id === songId);
	const without = own.reduce((q, t) => removeTake(q, t.id), p);
	const songs = without.songs.filter((s) => s.id !== songId);
	return { ...without, songs };
}

/** Whether any clip plays a take: else there is nothing to hear but the chords. */
export const playsSomething = (p: Project): boolean =>
	p.tracks.some((t) => t.clips.some((c) => activeTake(c) !== null));
