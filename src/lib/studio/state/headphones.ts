// What a singer hears while recording: the song as in the project, but with levels of one's own,
// the tune to sing on an instrument, and without what is about to be replaced. And a take's notes
// played beside its sound, to hear whether they are right. Only the player gets any of this
// (headphones.svelte.ts); the project never does.

import { sectionBeats, type Clip, type Note, type Project, type Track } from '../model';
import { GUIDE_TRACKS } from './guide';

/** One row of the headphones' mixer: a track's id, or the app's own chords, bass and beat together. */
export const GUIDE = 'guide';
/** Tracks this file adds. */
export const TUNE_TRACK = 'record-tune';
export const NOTES_TRACK = 'record-notes';

/** What was set for the headphones; what is missing is as in the project. */
export interface OwnLevel {
	/** dB; of the guide: more or less than usual. */
	level?: number;
	on?: boolean;
}

export interface Headphones {
	own: Readonly<Record<string, OwnLevel>>;
	/** The track that is recorded to: what was there before is not heard while singing it anew. */
	silent: string | null;
	/** Notes to sing for each section, from its start; null: not played. */
	tune: readonly (readonly Note[])[] | null;
	/** dB */
	tuneLevel: number;
}

const isGuide = (id: string) => (GUIDE_TRACKS as readonly string[]).includes(id);

/** Whether a track is heard as the project has it: audio/plan.ts, mixOf(). */
export const isHeard = (p: Pick<Project, 'tracks'>, t: Track): boolean =>
	!t.mute && (t.solo || !p.tracks.some((other) => other.solo));

/** A track that is only played, never kept: notes on one of the app's instruments. */
const played = (id: string, clips: Clip[], over: Partial<Track>): Track => ({
	id,
	name: '',
	kind: 'lead',
	style: '',
	clips,
	level: 0,
	pan: 0,
	mute: false,
	solo: false,
	...over
});

const notesClip = (id: string, o: Partial<Clip>, notes: readonly Note[], from = 0): Clip => ({
	id,
	sectionId: null,
	start: 0,
	length: 0,
	gain: 0,
	fadeIn: 0,
	fadeOut: 0,
	...o,
	takes: [
		{
			id,
			createdAt: 0,
			origin: { type: 'midi', name: '', instrument: 'lead' },
			assetId: null,
			from,
			fit: null,
			notes: [...notes],
			madeFor: null,
			kept: false
		}
	],
	active: id
});

/**
 * What goes to the headphones. A solo set elsewhere only says what is on to begin with: here every
 * track has its own switch.
 */
export function inHeadphones(p: Project, h: Headphones): Project {
	const guide = h.own[GUIDE] ?? {};
	const tracks = p.tracks
		// the tune has a switch of its own here
		.filter((t) => t.id !== 'guide-tune')
		.map((t): Track => {
			const guides = isGuide(t.id);
			const own = guides ? guide : (h.own[t.id] ?? {});
			const on = own.on ?? isHeard(p, t);
			return {
				...t,
				level: guides ? t.level + (own.level ?? 0) : (own.level ?? t.level),
				mute: !on || t.id === h.silent,
				solo: false
			};
		});
	if (h.tune) {
		const clips = p.sections.flatMap((s, i) => {
			const notes = h.tune?.[i] ?? [];
			return notes.length
				? [
						notesClip(
							`${TUNE_TRACK}-${s.id}`,
							{ sectionId: s.id, length: sectionBeats(s, p.meter) },
							notes
						)
					]
				: [];
		});
		if (clips.length) tracks.push(played(TUNE_TRACK, clips, { level: h.tuneLevel }));
	}
	return { ...p, tracks };
}

/** What is heard of a take whose notes are being corrected. */
export type Hearing = 'sound' | 'both' | 'notes';

/**
 * A take listened to with its notes on an instrument of the app, on the same beats. The two are a
 * little to either side, so that the ear can tell them apart.
 */
export function withNotes(p: Project, takeId: string, hearing: Hearing): Project {
	if (hearing === 'sound') return p;
	for (const track of p.tracks)
		for (const clip of track.clips) {
			const take = clip.takes.find((t) => t.id === takeId);
			if (!take || take.assetId === null || !take.notes.length) continue;
			const notes = played(
				NOTES_TRACK,
				[
					notesClip(
						NOTES_TRACK,
						{ sectionId: clip.sectionId, start: clip.start, length: clip.length },
						take.notes,
						take.from
					)
				],
				// where one track is heard alone, this one is too
				{ solo: track.solo, level: track.level - 4, pan: hearing === 'both' ? 0.35 : 0 }
			);
			const tracks = p.tracks.map((t) =>
				t !== track
					? t
					: hearing === 'notes'
						? { ...t, level: -60 }
						: { ...t, pan: Math.max(-1, t.pan - 0.35) }
			);
			return { ...p, tracks: [...tracks, notes] };
		}
	return p;
}
