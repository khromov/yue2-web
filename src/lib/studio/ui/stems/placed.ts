// The clips of the tracks where they lie in the song, and the way from one to the next with the keys.

import { beatsPerBar, sectionStarts, type Clip, type Project, type Track } from '../../model';
import type { Run } from '../../make/jobs';
import type { Held } from './stems-view.svelte';

export interface PlacedClip {
	clip: Clip;
	/** Quarter notes from the song's start. */
	from: number;
	to: number;
}

/** A track's clips in the order they are heard; those whose section is gone are left out. */
export function placedClips(
	sections: Project['sections'],
	meter: Project['meter'],
	track: Pick<Track, 'clips'>
): PlacedClip[] {
	const starts = sectionStarts({ sections, meter });
	return track.clips
		.flatMap((clip): PlacedClip[] => {
			const i = sections.findIndex((s) => s.id === clip.sectionId);
			if (clip.sectionId !== null && i < 0) return [];
			const from = (i < 0 ? 0 : starts[i]) + clip.start;
			return [{ clip, from, to: from + clip.length }];
		})
		.sort((a, b) => a.from - b.from);
}

/** Quarter notes to the end of the last section or the last clip, whichever is later. */
export function lengthOf(p: Pick<Project, 'sections' | 'meter' | 'tracks'>): number {
	const end = sectionStarts(p).at(-1)!;
	return p.tracks.reduce(
		(most, t) => placedClips(p.sections, p.meter, t).reduce((m, c) => Math.max(m, c.to), most),
		end
	);
}

/** The sections a clip lies over, as indices; null: none, it is behind the last one. */
export function sectionsUnder(
	starts: readonly number[],
	{ from, to }: Pick<PlacedClip, 'from' | 'to'>
): Run | null {
	const under = starts
		.slice(0, -1)
		.map((start, i) => i)
		// a touch at an end is not lying over it
		.filter((i) => starts[i] < to - 0.05 && starts[i + 1] > from + 0.05);
	return under.length ? { first: under[0], last: under[under.length - 1] } : null;
}

/**
 * The sections a clip is there for: the one it belongs to, also where it reaches over its end, or all
 * that one standing by itself lies over; null: none.
 */
export function runOfClip(
	{ sections, meter }: Pick<Project, 'sections' | 'meter'>,
	placed: PlacedClip
): Run | null {
	const own = sections.findIndex((s) => s.id === placed.clip.sectionId);
	return own >= 0
		? { first: own, last: own }
		: sectionsUnder(sectionStarts({ sections, meter }), placed);
}

/**
 * The clip of a track the panel is about once these sections are selected: the one that is selected
 * already if it lies there, else the only one there. null: there is none, or it is not to be said
 * which of several.
 */
export function clipIn(
	p: Pick<Project, 'sections' | 'meter'>,
	clips: readonly PlacedClip[],
	run: Run | null,
	selected: string | null = null
): string | null {
	if (!run) return null;
	const there = clips.filter((c) => {
		const own = runOfClip(p, c);
		if (!own) return false;
		return run.first === run.last
			? own.first <= run.first && own.last >= run.last
			: own.first === run.first && own.last === run.last;
	});
	if (there.some((c) => c.clip.id === selected)) return selected;
	// the section's own before one that only reaches into it
	const own = there.filter((c) => c.clip.sectionId !== null);
	const [only, ...others] = own.length ? own : there;
	return only && !others.length ? only.clip.id : null;
}

/** The bars a stretch of the song touches, from 1. */
export function barsOf(
	meter: Project['meter'],
	{ from, to }: Pick<PlacedClip, 'from' | 'to'>
): { from: number; to: number } {
	const bar = beatsPerBar(meter);
	const first = Math.floor(from / bar + 1e-3) + 1;
	return { from: first, to: Math.max(first, Math.ceil(to / bar - 1e-3)) };
}

/**
 * The clip an arrow leads to: the one before or after it on its track, or the nearest in time on the
 * next track above or below that has any. null: there is none.
 */
export function clipBeside(
	lanes: readonly (readonly PlacedClip[])[],
	clipId: string | null,
	key: string
): string | null {
	const lane = lanes.findIndex((l) => l.some((c) => c.clip.id === clipId));
	if (lane < 0) return lanes.find((l) => l.length)?.[0].clip.id ?? null;
	const at = lanes[lane].findIndex((c) => c.clip.id === clipId);
	switch (key) {
		case 'ArrowLeft':
			return lanes[lane][at - 1]?.clip.id ?? null;
		case 'ArrowRight':
			return lanes[lane][at + 1]?.clip.id ?? null;
		case 'Home':
			return lanes[lane][0].clip.id;
		case 'End':
			return lanes[lane].at(-1)!.clip.id;
		case 'ArrowUp':
		case 'ArrowDown': {
			const step = key === 'ArrowUp' ? -1 : 1;
			const { from, to } = lanes[lane][at];
			for (let i = lane + step; i >= 0 && i < lanes.length; i += step) {
				if (!lanes[i].length) continue;
				const apart = (c: PlacedClip) => Math.abs(c.from + c.to - from - to);
				return lanes[i].reduce((a, b) => (apart(b) < apart(a) ? b : a)).clip.id;
			}
			return null;
		}
		default:
			return null;
	}
}

// ------------------------------------------------------------------------------------ while dragged

/** A clip as the timeline shows it. */
export interface ShownClip extends PlacedClip {
	/** Quarter notes its takes begin later than the clip has them: its start is being trimmed. */
	later: number;
	/** Seconds. */
	fadeIn: number;
	fadeOut: number;
	/** The one that will be there once the pointer lets go: a copy. */
	copy: boolean;
}

/**
 * What a lane shows: its clips, with the one the pointer holds where it is held. `source` is where
 * that one was, on whichever track.
 */
export function shownClips(
	own: readonly PlacedClip[],
	trackId: string,
	held: Held | null,
	source: PlacedClip | null
): ShownClip[] {
	const still = (c: PlacedClip): ShownClip => ({
		...c,
		later: 0,
		fadeIn: c.clip.fadeIn,
		fadeOut: c.clip.fadeOut,
		copy: false
	});
	if (!held || !source) return own.map(still);
	const { from, to, fadeIn, fadeOut, copy } = held;
	const later = held.what === 'move' ? 0 : from - source.from;
	const moving: ShownClip = { ...source, from, to, later, fadeIn, fadeOut, copy };
	const stay = own.filter((c) => copy || c.clip.id !== held.clipId).map(still);
	return held.trackId === trackId ? [...stay, moving] : stay;
}

/** Which of the rows in the height of its lane a clip takes, and how many there are where it lies. */
export interface Row {
	row: number;
	rows: number;
}

/** Less than this much of two clips at once is a rounding error (quarter notes). */
const AT_ONCE = 0.05;

/** Clips of one lane that lie on the same bars, one below the other: all of them are heard. */
export function rowsOf(clips: readonly Pick<ShownClip, 'from' | 'to'>[]): Row[] {
	const out: Row[] = clips.map(() => ({ row: 0, rows: 1 }));
	const order = clips.map((_, i) => i).sort((a, b) => clips[a].from - clips[b].from);
	/** Those that hang together, and where each of their rows is free again. */
	let group: number[] = [];
	let ends: number[] = [];
	const close = () => {
		for (const i of group) out[i].rows = ends.length;
		[group, ends] = [[], []];
	};
	for (const i of order) {
		const { from, to } = clips[i];
		if (ends.every((end) => from > end - AT_ONCE)) close();
		const free = ends.findIndex((end) => from > end - AT_ONCE);
		out[i].row = free < 0 ? ends.length : free;
		ends[out[i].row] = to;
		group.push(i);
	}
	close();
	return out;
}
