// Where a song's sections lie in it: in its beats, its seconds and its music frames.

import { FRAME_RATE } from '../../yue2/constants';
import {
	beatsPerBar,
	secondsPerBeat,
	sectionStarts,
	type Clip,
	type Fit,
	type Meter,
	type Note,
	type Song,
	type Take
} from '../model';
import { parseKey } from '../theory/keys';
import { parseMeter, readScore, type ReadScore, type VoiceId } from '../theory/score';
import { SAME } from '../theory/spans';

/** Beats this close are one place. Places are kept in seconds and come back a little off. */
export const NEAR = 1e-3;

/** What a song was made in. The project may have gone on to something else since. */
export interface SongHead {
	tempo: number;
	meter: Meter;
	key: string;
}

/** Read from the song's score, the one place that says; null for one made without a score. */
export function songHead(song: Pick<Song, 'request'>): SongHead | null {
	const field = (name: string) =>
		new RegExp(`^${name}:(.*)$`, 'm').exec(song.request.abc)?.[1].trim() ?? '';
	const tempo = Number(/=\s*(\d+(?:\.\d+)?)/.exec(field('Q'))?.[1]);
	const meter = parseMeter(field('M'))?.meter;
	const key = parseKey(field('K'))?.name;
	return tempo > 0 && meter && key ? { tempo, meter, key } : null;
}

/** Where each section of a song begins, in its beats, and where the last one ends. */
export function songStarts(song: Pick<Song, 'sections' | 'request'>, otherwise: Meter): number[] {
	return sectionStarts({ sections: song.sections, meter: songHead(song)?.meter ?? otherwise });
}

/** Notes that begin before `end`, none held past it. */
export const notesTo = (notes: readonly Note[], end: number): Note[] =>
	notes.flatMap((n) =>
		n.start < end - SAME ? [{ ...n, length: Math.min(n.length, end - n.start) }] : []
	);

/** The scores songs were asked with. Each is read once: a song's request never changes. */
const scores = new WeakMap<Song['request'], ReadScore>();

function scoreAsked({ request }: Pick<Song, 'request'>): ReadScore {
	let score = scores.get(request);
	if (!score) scores.set(request, (score = readScore(request.abc)));
	return score;
}

/**
 * The notes a song's score has for its singer, or for its instruments, in one row, in beats from the
 * song's start. That is where a guide tune is found again: neither the project nor the song's record
 * of its sections has it, as nobody wrote it (tunes.ts).
 */
export function askedNotes(song: Pick<Song, 'request'>, voice: VoiceId): Note[] {
	const { meter, sections } = scoreAsked(song);
	const bar = beatsPerBar(meter);
	let start = 0;
	return sections.flatMap((s) => {
		const at = start;
		start += s.bars * bar;
		return s[voice].map((n) => ({ ...n, start: at + n.start }));
	});
}

/**
 * songStarts() as the model was asked for the song. A section that is split in the project is split
 * in the song's record too (sections.ts), never in its score.
 */
export function askedStarts(song: Pick<Song, 'sections' | 'request'>, otherwise: Meter): number[] {
	const starts = songStarts(song, otherwise);
	const bar = beatsPerBar(songHead(song)?.meter ?? otherwise);
	const asked = [0];
	for (const { bars } of scoreAsked(song).sections)
		asked.push(asked[asked.length - 1] + bars * bar);
	const known = (at: number) => starts.some((s) => Math.abs(s - at) < NEAR);
	// a song with another score than its sections: then they are all there is to go by
	const same = Math.abs(asked[asked.length - 1] - starts[starts.length - 1]) < NEAR;
	return same && asked.every(known) ? asked : starts;
}

/** Seconds into a sound where a beat of what it plays is heard. */
export function beatSeconds(fit: Fit, beat: number, tempo: number): number {
	return fit.offset + beat * secondsPerBeat(tempo) * fit.rate;
}

/** A stretch of a song that keeps one beat, from the end of the one before it. */
export interface SongBeat {
	/** Of the opening that began it; null: it is that of the first song in the row of `parentId`. */
	id: string | null;
	/** In quarter notes from the song's start. */
	until: number;
	fit: Fit;
}

type Beats = Pick<Song, 'fit' | 'openings' | 'ledBy'>;

export const beatsIn = ({ fit, openings = [], ledBy }: Beats): SongBeat[] => [
	...openings,
	{ id: ledBy ?? null, until: Infinity, fit }
];

/** What of the song says so. */
export function ofBeats(beats: readonly SongBeat[]): Beats {
	const { fit, id: ledBy } = beats[beats.length - 1];
	const openings = beats.slice(0, -1).flatMap((b) => (b.id === null ? [] : [{ ...b, id: b.id }]));
	return { fit, ...(openings.length && { openings }), ...(ledBy !== null && { ledBy }) };
}

/** The song with other fits, for the same stretches. */
export const withFits = (song: Song, change: (b: SongBeat) => Fit): Song => ({
	...song,
	...ofBeats(beatsIn(song).map((b) => ({ ...b, fit: change(b) })))
});

/** The stretch a beat of a song lies in. */
export const beatAt = (song: Beats, beat: number): SongBeat =>
	beatsIn(song).find((b) => beat < b.until - NEAR)!;

/** Where the beats of a song are around one of them. */
export const fitAt = (song: Beats, beat: number): Fit => beatAt(song, beat).fit;

/**
 * The beat that music made from a beat of the song on keeps: that of what leads into it. At the
 * song's start nothing does, and what was there is the best guess.
 */
export const beatInto = (song: Beats, beat: number): SongBeat =>
	beatsIn(song).find((b) => b.until > beat - NEAR)!;

/**
 * A beat of its song that a take keeps time with: the one it begins at, but for a clip that was pulled
 * out over the end of a remade start. Its take is still in time with where it was cut from, and has
 * the fit of that.
 */
export function beatOfTake(song: Beats, take: Pick<Take, 'from' | 'fit'>, tempo: number): number {
	const at = take.from / secondsPerBeat(tempo);
	const beats = beatsIn(song);
	const own = beats.filter((b) => take.fit && sameFit(b.fit, take.fit));
	const here = beatAt(song, at);
	// two that are alike, or a stem that begins later than its song: then the place has to say it
	if (own.length !== 1 || own[0].until === here.until) return at;
	return beats[beats.indexOf(own[0]) - 1]?.until ?? 0;
}

/**
 * Seconds before a beat that a song is cut for it: room for the crossfade to be over when the beat
 * comes, and for what comes a hair early.
 */
export const LEAD = 0.03;

/** The music frame to cut a song at so that everything from a beat on is behind the cut. */
export function cutFrame(fit: Fit, beat: number, tempo: number): number {
	return Math.max(0, Math.floor((beatSeconds(fit, beat, tempo) - LEAD) * FRAME_RATE));
}

/** The same sound against the grid of another tempo. */
export function retime(fit: Fit, from: number, to: number): Fit {
	return from === to ? fit : { ...fit, rate: (fit.rate * to) / from };
}

/** Going to another tempo and back leaves rounding behind. */
export const sameFit = (a: Fit, b: Fit) =>
	Math.abs(a.offset - b.offset) < 1e-6 &&
	Math.abs(a.rate / b.rate - 1) < 1e-9 &&
	a.confidence === b.confidence;

/** The song a take was cut from; null when it was not, or when the song is gone. */
export function songOf(songs: readonly Song[], take: Take): Song | null {
	const { origin } = take;
	if (origin.type !== 'split' && origin.type !== 'solo') return null;
	return songs.find((s) => s.id === origin.songId) ?? null;
}

/** What a clip plays of a song. */
export interface PlaceInSong {
	/** Index of the song's section. */
	index: number;
	/** Where in it the clip's own section begins: 0 but for the later part of one that was split. */
	within: number;
	/**
	 * Quarter notes from there to the end of the section as the model was asked for it, the last of
	 * these: so far it is one piece of music. Before it, to each place where it was split since.
	 */
	ends: number[];
}

/**
 * Which section of its song a take plays. Told by the place, not by the section's id: a copied
 * section has another id and plays the same music.
 */
export function placeInSong(
	song: Song,
	clip: Pick<Clip, 'start' | 'sectionId'>,
	take: Pick<Take, 'from'>,
	project: { tempo: number; meter: Meter }
): PlaceInSong | null {
	const starts = songStarts(song, project.meter);
	// a clip that stands by itself has no section it could begin later than
	const later = clip.sectionId === null ? 0 : clip.start;
	const at = take.from / secondsPerBeat(project.tempo) - later;
	const index = starts.findLastIndex((s) => s <= at + NEAR);
	if (index < 0 || index >= song.sections.length) return null;
	const within = Math.max(0, at - starts[index]);
	const last = askedStarts(song, project.meter).find((s) => s > starts[index] + NEAR)!;
	return {
		index,
		within: within < NEAR ? 0 : within,
		ends: starts
			.filter((s, i) => i > index && s < last + NEAR)
			.map((s) => s - starts[index] - within)
	};
}

/** Whether two songs have one and the same music in a section: one took it over from the other. */
export function sameMusic(
	a: { song: Song; index: number },
	b: { song: Song; index: number },
	project: { tempo: number; meter: Meter }
): boolean {
	if (a.song.id === b.song.id) return a.index === b.index;
	const [x, y] = [a, b].map(({ song, index }) => {
		const starts = songStarts(song, project.meter);
		const [from, to] = [starts[index], starts[index + 1]].map((beat) =>
			cutFrame(fitAt(song, beat), beat, project.tempo)
		);
		return { tokens: song.tokens, from, to: Math.min(to, song.tokens.length) };
	});
	// Only as far as both have it: a start that was put right by hand ends by its own beat in a song that
	// goes on from it, and by the next one's in the song before. And a cut may be a frame off, where the
	// length before it was rounded to whole ones
	const from = x.from + 3;
	const to = x.from + Math.min(x.to - x.from, y.to - y.from) - 3;
	if (to <= from) return false;
	return [0, -1, 1, -2, 2].some((shift) => {
		const by = y.from - x.from + shift;
		for (let k = from; k < to; k++) if (x.tokens[k] !== y.tokens[k + by]) return false;
		return true;
	});
}
