// How loud each track is in each section and in the whole song, from what its sounds were measured
// at (loudness.svelte.ts), the clips' gains and the faders. The sounds are measured once; after
// that a fader moves the numbers and nothing is read again. Pure.

import { planProject, type PlannedNote, type Source } from '../../audio/plan';
import { frameOfBeat, RATE, SILENT_DB } from '../../audio/sound';
import { sectionStarts, type Project, type Track } from '../../model';
import { findClip, setClip } from '../../state/edits';

/** What of a clip is heard in one section: measured as one. */
export interface Piece {
	/** The same for the same samples. */
	key: string;
	trackId: string;
	clipId: string;
	sectionId: string;
	seconds: number;
	what:
		| { type: 'sound'; assetId: string; from: number; frames: number }
		| { type: 'notes'; instrument: string; notes: PlannedNote[]; from: number; frames: number };
}

/** Less than this of a sound in a section is what rings over from the one before (seconds). */
const LEAST = 0.4;

function partOf(source: Source, from: number, to: number): Pick<Piece, 'key' | 'what'> {
	const into = from - source.at;
	const frames = to - from;
	if (source.type === 'notes') {
		const { instrument, notes } = source;
		// their places count from the clip's start: moved with its section it is the same music
		const own = notes.map((n) => ({ ...n, at: n.at - source.at }));
		return {
			key: `${instrument} ${into} ${frames} ${JSON.stringify(own.map(Object.values))}`,
			what: { type: 'notes', instrument, notes: own, from: into, frames }
		};
	}
	// as it is stored: how loud it is doesn't depend on its tempo, and stretching it takes long
	const start = Math.round((source.offset + into) * source.rate);
	const length = Math.round(frames * source.rate);
	return {
		key: `${source.assetId} ${start} ${length}`,
		what: { type: 'sound', assetId: source.assetId, from: start, frames: length }
	};
}

/** Everything that plays, cut at the sections. */
export function piecesOf(p: Project): Piece[] {
	const bounds = sectionStarts(p).map((beat) => frameOfBeat(beat, p.tempo));
	return planProject(p).sources.flatMap((source) =>
		p.sections.flatMap((section, i): Piece[] => {
			const from = Math.max(source.at, bounds[i]);
			const to = Math.min(source.at + source.frames, bounds[i + 1]);
			const seconds = (to - from) / RATE;
			if (seconds < Math.min(LEAST, (bounds[i + 1] - bounds[i]) / RATE / 2)) return [];
			const { trackId, clipId } = source;
			return [{ trackId, clipId, sectionId: section.id, seconds, ...partOf(source, from, to) }];
		})
	);
}

/** dB as loud as it is to the ear; null: silent. */
export type Loud = number | null;

export interface Heard {
	/** Where it plays: its rests don't make it quieter. */
	whole: Loud;
	/** By section id; none: nothing of it plays there, or it isn't measured yet. */
	sections: Readonly<Partial<Record<string, Loud>>>;
}

export interface Balance {
	/** Every track with its fader and its clips' gains, whether muted or not; by track id. */
	tracks: Readonly<Record<string, Heard>>;
	/** All that is heard together, before the song's own fader. */
	mix: Heard;
}

const power = (db: number) => 10 ** (db / 10);
const dB = (p: number): Loud => (p > 0 ? 10 * Math.log10(p) : null);

/** Sounds one after the other: the mean of their powers over the time they play. */
function together(parts: readonly { db: number; seconds: number }[]): Loud {
	const seconds = parts.reduce((sum, x) => sum + x.seconds, 0);
	return seconds ? dB(parts.reduce((sum, x) => sum + power(x.db) * x.seconds, 0) / seconds) : null;
}

/** Sounds at once: their powers add up. */
export const sum = (all: readonly Loud[]): Loud =>
	dB(all.reduce<number>((s, x) => s + (x === null ? 0 : power(x)), 0));

/** Whether a track is heard: a muted one never, the others not beside one on solo. */
export const isHeard = (t: Pick<Track, 'mute' | 'solo'>, tracks: readonly Pick<Track, 'solo'>[]) =>
	!t.mute && (t.solo || !tracks.some((x) => x.solo));

/** `measured`: a piece's loudness by its key; undefined: not known yet. */
export function balanceOf(
	p: Project,
	pieces: readonly Piece[],
	measured: (key: string) => Loud | undefined
): Balance {
	const gains = new Map(p.tracks.flatMap((t) => t.clips.map((c) => [c.id, c.gain] as const)));
	const tracks: Record<string, Heard> = {};
	for (const track of p.tracks) {
		const parts = pieces.flatMap((piece) => {
			const db = piece.trackId === track.id ? measured(piece.key) : undefined;
			if (db === undefined) return [];
			const silent = db === null || track.level <= SILENT_DB;
			const { sectionId, seconds, clipId } = piece;
			return [{ sectionId, seconds, db: silent ? null : db + track.level + gains.get(clipId)! }];
		});
		const heard = parts.filter((x): x is typeof x & { db: number } => x.db !== null);
		tracks[track.id] = {
			whole: together(heard),
			sections: Object.fromEntries(
				parts.map(({ sectionId }) => [
					sectionId,
					together(heard.filter((x) => x.sectionId === sectionId))
				])
			)
		};
	}

	const playing = p.tracks.filter((t) => isHeard(t, p.tracks)).map((t) => tracks[t.id]);
	const bounds = sectionStarts(p);
	const sections: Record<string, Loud> = {};
	const over: { db: number; seconds: number }[] = [];
	p.sections.forEach(({ id }, i) => {
		const here = playing.filter((h) => id in h.sections);
		if (!here.length) return;
		const db = (sections[id] = sum(here.map((h) => h.sections[id]!)));
		if (db !== null) over.push({ db, seconds: bounds[i + 1] - bounds[i] });
	});
	return { tracks, mix: { whole: together(over), sections } };
}

// ------------------------------------------------------------------------- a section's own level

/** What can be done about a track's level in one section. */
export type Place =
	/** Nothing of it is there, or nothing that plays. */
	| { type: 'none' }
	/** One clip over several sections has one level: it has to be cut first. */
	| { type: 'shared'; clipId: string }
	/** Its own clips there, and the first one's gain. */
	| { type: 'own'; clipIds: string[]; gain: number };

export function placeOf(track: Track, sectionId: string, pieces: readonly Piece[]): Place {
	const here = pieces.filter((x) => x.trackId === track.id && x.sectionId === sectionId);
	const clips = track.clips.filter((c) => here.some((x) => x.clipId === c.id));
	if (!clips.length) return { type: 'none' };
	const shared = clips.find((c) =>
		pieces.some((x) => x.clipId === c.id && x.sectionId !== sectionId)
	);
	return shared
		? { type: 'shared', clipId: shared.id }
		: { type: 'own', clipIds: clips.map((c) => c.id), gain: clips[0].gain };
}

/** The track's level in one section: its clips there all go up or down by the same. */
export function setOffset(p: Project, place: Extract<Place, { type: 'own' }>, db: number): Project {
	const gains = place.clipIds.map((id) => findClip(p, id)?.clip.gain ?? 0);
	const by = db - gains[0];
	if (!by) return p;
	return place.clipIds.reduce(
		(q, id, i) => setClip(q, id, { gain: Math.round((gains[i] + by) * 10) / 10 }),
		p
	);
}
