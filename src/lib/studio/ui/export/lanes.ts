// The song as a map of what goes into a file: a lane for each stem, or for the chords and each line
// of notes, with blocks where something is, all as shares of the file's length.

import type { NoteSource } from '../../audio/plan';
import { frameOfBeat } from '../../audio/sound';
import type { Run } from '../../make/jobs';
import {
	secondsPerBeat,
	sectionStarts,
	type Note,
	type Project,
	type StemKind,
	type Track
} from '../../model';
import { waveOf } from '../../state/waves.svelte';
import { placeChords } from '../../theory/spans';
import { placeIn, type Going } from './going';
import { trackNames } from '../shared/names';
import { pitchEnds } from '../song/outline';
import type { Span } from './parts';

export interface Block {
	id: string;
	/** 0..1 of the span; it may begin before it and end after it. */
	left: number;
	width: number;
	/** What of which sound is drawn in it. */
	wave: { assetId: string; from: number; to: number } | null;
	/** Or its notes, as an SVG path in a box of 1 by 1. */
	notes: string | null;
	/** Or a word: a chord. */
	text: string;
	clipId: string | null;
	/** dB, the clip's own. */
	gain: number;
}

export interface Lane {
	id: string;
	name: string;
	/** null: it is no stem (the chords). */
	stem: StemKind | null;
	/** It is not in the file: muted, or another is on solo. */
	left: boolean;
	blocks: Block[];
}

const EMPTY = { wave: null, notes: null, text: '', clipId: null, gain: 0 };

/** The stems of a mix, those that are left out as well. */
export function soundLanes(going: Going): Lane[] {
	const { project: p, span, heard, left } = going;
	const names = trackNames(p.tracks);
	const lane = (track: Track): Lane => ({
		id: track.id,
		name: names[track.id],
		stem: track.kind,
		left: left.includes(track),
		blocks: track.clips.flatMap((clip) => {
			const take = clip.takes.find((t) => t.id === clip.active);
			const place = take && placeIn(p, clip, span);
			if (!place) return [];
			const from = take.from / secondsPerBeat(p.tempo);
			return {
				...EMPTY,
				...place,
				id: clip.id,
				clipId: clip.id,
				gain: clip.gain,
				wave: waveOf(p, clip, take),
				notes: take.assetId === null ? notesPath(take.notes, from, from + clip.length) : null
			};
		})
	});
	const shown = new Set([...heard, ...left]);
	return p.tracks.filter((t) => shown.has(t)).map(lane);
}

/**
 * What the MIDI file has: the chords, the written tunes and the stems that are notes. Muted ones too:
 * notes are for working on elsewhere, and a part is often muted because a stem was made from it.
 */
export function midiLanes(
	p: Project,
	run: Run,
	going: Going,
	names: { chords: string; tune: string }
): Lane[] {
	const { span } = going;
	const starts = sectionStarts(p);
	const all = Math.max(1, span.to - span.from);
	const share = (beat: number) => (frameOfBeat(beat, p.tempo) - span.from) / all;
	const sections = p.sections.map((s, i) => ({ s, i })).slice(Math.max(0, run.first), run.last + 1);

	const chords = sections.flatMap(({ s, i }) =>
		placeChords(s.chords)
			.filter((c) => c.chord && starts[i] + c.start < starts[i + 1])
			.map((c): Block => {
				const from = starts[i] + c.start;
				const to = Math.min(starts[i + 1], from + c.beats);
				return {
					...EMPTY,
					id: `${s.id} ${c.start}`,
					left: share(from),
					width: share(to) - share(from),
					text: c.chord
				};
			})
	);
	const tune = sections.flatMap(({ s, i }): Block[] => {
		if (!s.melody.length) return [];
		const [left, right] = [share(starts[i]), share(starts[i + 1])];
		const notes = notesPath(s.melody, 0, starts[i + 1] - starts[i]);
		return [{ ...EMPTY, id: s.id, left, width: right - left, notes }];
	});
	const own = trackNames(p.tracks);
	const tracks = p.tracks.flatMap((track): Lane[] => {
		const blocks = going.written.flatMap((s) =>
			s.type === 'notes' && s.trackId === track.id ? [sourceBlock(s, span, all)] : []
		);
		return blocks.length
			? [{ id: track.id, name: own[track.id], stem: track.kind, left: false, blocks }]
			: [];
	});
	const lanes: Lane[] = [
		{ id: 'chords', name: names.chords, stem: null, left: false, blocks: chords },
		{ id: 'tune', name: names.tune, stem: 'vocals', left: false, blocks: tune },
		...tracks
	];
	return lanes.filter((l) => l.blocks.length);
}

function sourceBlock(s: NoteSource, span: Span, all: number): Block {
	const notes = s.notes.map((n) => ({ ...n, start: n.at - s.at, length: n.frames }));
	return {
		...EMPTY,
		id: s.clipId,
		clipId: s.clipId,
		left: (s.at - span.from) / all,
		width: s.frames / all,
		notes: notesPath(notes, 0, s.frames)
	};
}

/** Fewer semitones than this look like leaps. */
const LEAST_RANGE = 12;

/**
 * Notes as bars in a box of 1 by 1, time to the right and pitch upwards: a path for an SVG that is
 * stretched over its block. `from` and `to` in the notes' own unit.
 */
export function notesPath(
	notes: readonly Pick<Note, 'start' | 'length' | 'pitch'>[],
	from: number,
	to: number
): string {
	const seen = notes.filter((n) => n.start < to && n.start + n.length > from);
	if (!seen.length || to <= from) return '';
	const { low, high } = pitchEnds(seen);
	const range = Math.max(LEAST_RANGE, high - low + 1);
	const base = low - (range - (high - low + 1)) / 2;
	const round = (x: number) => +x.toFixed(4);
	return seen
		.map((n) => {
			const a = Math.max(from, n.start);
			const b = Math.min(to, n.start + n.length);
			const x = round((a - from) / (to - from));
			const y = round(1 - (n.pitch - base + 1) / range);
			return `M${x} ${y}h${round((b - a) / (to - from))}v${round(1 / range)}H${x}z`;
		})
		.join('');
}
