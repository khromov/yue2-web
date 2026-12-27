// What the studio can be asked to make or to listen to, and why it may have to say no before
// anything begins. Plain data: a waiting job is one of these, and is worked out (recipes.ts) from
// the project as it is when its turn comes.

import {
	secondsPerBeat,
	sectionStarts,
	type Project,
	type StemKind,
	type Strength
} from '../model';
import type { Run } from '../make/jobs';
import { runOf } from '../make/jobs';
import { LONGEST_SONG } from '../make/request';
import { linesOf, soloProblem } from '../make/solo';
import type { Density } from '../theory/lines';
import type { TuneChoice } from '../make/tunes';
import type { SplitterId } from '../separation/catalog';
import { findTake } from './edits';

/** Where a stem that is made alone has its notes from. */
export type StemNotes =
	/** A line written from the section's chords; for a voice the sections' tunes. */
	| { from: 'chords'; density?: Density; seed?: number }
	/** A take's: MIDI, or a recording, which is listened to first where nobody has yet. */
	| { from: 'take'; takeId: string }
	/** What plays on a track over the sections. */
	| { from: 'track'; trackId: string };

/**
 * Whether the new takes are heard at once. auto: where nothing played, or what did is out of date;
 * else the person chooses among them.
 */
export type Use = boolean | 'auto';

export type Order =
	| { kind: 'song'; takes: number; use: Use; tune: TuneChoice }
	/** Section ids, as indices move while a job waits. `strength`: for this once. */
	| {
			kind: 'sections';
			first: string;
			last: string;
			takes: number;
			strength: Strength | null;
			use: Use;
			/** What is sung where nobody wrote a tune (make/tunes.ts): another one, or the one heard now. */
			tune: TuneChoice;
	  }
	| {
			kind: 'stem';
			/** null: the first track of the kind, or a new one. */
			trackId: string | null;
			stem: StemKind;
			/** The words for the model; null: the track's own. */
			style: string | null;
			first: string;
			last: string;
			takes: number;
			notes: StemNotes;
			/** Keep only what the splitter takes for the instrument. */
			clean: boolean;
			use: Use;
	  }
	/** Without a splitter: with the one that is chosen when its turn comes. */
	| { kind: 'split'; songId: string; splitter?: SplitterId }
	/** Notes in what a take plays. */
	| { kind: 'notes'; takeId: string }
	/** Tempo and key of a file's or a recording's sound. */
	| { kind: 'measure'; takeId: string };

export type JobKind = Order['kind'];

/** Two at a time: one that needs the GPU, one that listens. */
export type Lane = 'gpu' | 'ear';
export const laneOf = (kind: JobKind): Lane =>
	kind === 'notes' || kind === 'measure' ? 'ear' : 'gpu';

/**
 * Why nothing can be made now.
 *
 *   opening         no project is open yet
 *   read-only       another tab has it, or it is from a later version
 *   no-storage      the browser keeps nothing for this page
 *   no-webgpu       this browser can't, and there is no server
 *   server-down, server-old, server-no-model   the server chosen can't
 *   no-sections     there is nothing to make
 *   too-long        longer than the model holds at once
 *   nothing-to-sing, nothing-to-play   for a stem alone: no words and no tune, no chords
 *   gone            what it was about is no longer in the project
 *   no-sound        there is no sound to listen to
 */
export const REFUSALS = [
	'opening',
	'read-only',
	'no-storage',
	'no-webgpu',
	'server-down',
	'server-old',
	'server-no-model',
	'no-sections',
	'too-long',
	'nothing-to-sing',
	'nothing-to-play',
	'gone',
	'no-sound'
] as const;
export type Refusal = (typeof REFUSALS)[number];

const secondsOf = (p: Project, run: Run): number => {
	const starts = sectionStarts(p);
	return (starts[run.last + 1] - starts[run.first]) * secondsPerBeat(p.tempo);
};

/** The notes an order for a stem is made from; undefined: written from the chords. */
export function linesFor(
	p: Project,
	order: Extract<Order, { kind: 'stem' }>,
	run: Run
): ReturnType<typeof linesOf> | undefined {
	const { notes } = order;
	if (notes.from === 'chords') return undefined;
	return notes.from === 'track'
		? linesOf(p, notes.trackId, run)
		: linesOfTake(p, notes.takeId, run);
}

/** The notes of one take over a run, for each section, whatever else plays on its track. */
export function linesOfTake(
	p: Project,
	takeId: string,
	run: Run
): ReturnType<typeof linesOf> | undefined {
	const found = findTake(p, takeId);
	if (!found) return undefined;
	const only = { ...found.track, clips: [{ ...found.clip, active: takeId }] };
	return linesOf({ ...p, tracks: [only] }, only.id, run);
}

/** What in the project stands against an order; null: nothing. */
export function refusalOf(p: Project, order: Order, longest = LONGEST_SONG): Refusal | null {
	switch (order.kind) {
		case 'song':
			if (!p.sections.length) return 'no-sections';
			return secondsOf(p, { first: 0, last: p.sections.length - 1 }) > longest ? 'too-long' : null;
		case 'sections': {
			const run = runOf(p, order.first, order.last);
			if (!run) return p.sections.length ? 'gone' : 'no-sections';
			return secondsOf(p, run) > longest ? 'too-long' : null;
		}
		case 'stem': {
			const run = runOf(p, order.first, order.last);
			if (!run) return p.sections.length ? 'gone' : 'no-sections';
			if (order.trackId !== null && !p.tracks.some((t) => t.id === order.trackId)) return 'gone';
			if (secondsOf(p, run) > longest) return 'too-long';
			if (order.notes.from === 'take') {
				const take = findTake(p, order.notes.takeId)?.take;
				if (!take) return 'gone';
				// it is listened to when its turn comes
				if (!take.notes.length) return take.assetId === null ? 'nothing-to-play' : null;
			}
			return soloProblem(p, { run, kind: order.stem, lines: linesFor(p, order, run) });
		}
		case 'split': {
			const song = p.songs.find((s) => s.id === order.songId && s.kind === 'band');
			return song && p.assets.some((a) => a.id === song.assetId) ? null : 'gone';
		}
		case 'notes':
		case 'measure': {
			const take = findTake(p, order.takeId)?.take;
			if (!take) return 'gone';
			return p.assets.some((a) => a.id === take.assetId) ? null : 'no-sound';
		}
	}
}
