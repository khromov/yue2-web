// What to look at before a file is made: whatever would make it other than the person thinks. None
// of it stands in the way. Alike things are one line, however many sections they are in, and each
// line knows the place where it is put right.

import type { Run } from '../../make/jobs';
import type { SectionState, StaleReason } from '../../make/stale';
import { clipStart, sectionStarts, type Clip, type Project } from '../../model';
import { SAME } from '../../theory/spans';
import type { Going } from './going';
import type { Kind } from './kinds';

export type Check =
	/** Sounds that are gone from storage: there is silence in their place. */
	| { type: 'lost'; trackIds: string[]; clipId: string }
	/** Only these are heard. */
	| { type: 'solo'; trackIds: string[] }
	/** Something for this part of the song is still being made. */
	| { type: 'making' }
	/** Nothing is made there. `guide`: chords are heard there all the same, but only here. */
	| { type: 'silent'; sectionIds: string[]; guide: boolean }
	| { type: 'stale'; sectionIds: string[]; reasons: readonly StaleReason[] }
	/** The music ends before the section does. */
	| { type: 'open'; sectionIds: string[] }
	/** Muted, or turned all the way down. */
	| { type: 'muted'; trackIds: string[] }
	/** For the MIDI file. */
	| { type: 'chordless'; sectionIds: string[] };

export interface CheckFacts {
	/** studio.sectionStates */
	states: readonly SectionState[];
	/** Ids of sounds that can't be read any more. */
	lost: readonly string[];
	/** Sections something is being made for now. */
	making: ReadonlySet<string>;
	/** The chords stand in where no band plays. */
	guide: boolean;
	going: Going;
}

/** Less than this at a section's end is no gap (quarter notes). */
const GAP = 1;

export function checksFor(kind: Kind, p: Project, run: Run, facts: CheckFacts): Check[] {
	if (kind === 'lyrics') return [];
	if (kind === 'project') {
		const lost = lostCheck(p, facts.lost);
		return lost ? [lost] : [];
	}
	const inRun = p.sections.slice(run.first, run.last + 1);
	if (kind === 'midi') {
		const bare = inRun.filter((s) => !s.chords.some((c) => c.chord)).map((s) => s.id);
		return bare.length ? [{ type: 'chordless', sectionIds: bare }] : [];
	}

	const out: Check[] = [];
	const { going } = facts;
	const ids = new Set(inRun.map((s) => s.id));
	const lost = lostCheck(heardIn(p, run, going), facts.lost);
	if (lost) out.push(lost);

	const soloed = p.tracks.filter((t) => t.solo && !t.mute);
	if (soloed.length && going.left.some((t) => !t.mute))
		out.push({ type: 'solo', trackIds: soloed.map((t) => t.id) });
	if ([...facts.making].some((id) => ids.has(id))) out.push({ type: 'making' });

	const states = facts.states.filter((s) => ids.has(s.sectionId) && !facts.making.has(s.sectionId));
	const free = playsFree(p);
	const silent = states.filter((s) => s.silent && !free(s.sectionId)).map((s) => s.sectionId);
	if (silent.length) out.push({ type: 'silent', sectionIds: silent, guide: facts.guide });

	const groups = new Map<string, Extract<Check, { type: 'stale' }>>();
	for (const { sectionId, reasons } of states) {
		if (!reasons.length) continue;
		const group = groups.get(reasons.join());
		if (group) group.sectionIds.push(sectionId);
		else groups.set(reasons.join(), { type: 'stale', sectionIds: [sectionId], reasons });
	}
	out.push(...groups.values());

	const open = states
		.filter((s) => !s.silent && s.open >= GAP && !free(s.sectionId))
		.map((s) => s.sectionId);
	if (open.length) out.push({ type: 'open', sectionIds: open });

	const muted = going.left.filter((t) => t.mute || !soloed.length).map((t) => t.id);
	if (muted.length) out.push({ type: 'muted', trackIds: muted });
	return out;
}

/** The project with only the takes that a mix of these sections plays, on the tracks heard in it. */
function heardIn(p: Project, run: Run, { mix }: Going): Pick<Project, 'tracks'> {
	const starts = sectionStarts(p);
	const loud = new Set(mix.tracks.filter((t) => t.gain > 0).map((t) => t.id));
	const inRun = (c: Clip) => {
		const at = clipStart(p, c);
		return (
			at !== null && at < starts[run.last + 1] - SAME && at + c.length > starts[run.first] + SAME
		);
	};
	const tracks = p.tracks
		.filter((t) => loud.has(t.id))
		.map((track) => ({
			...track,
			clips: track.clips
				.filter(inRun)
				.map((c) => ({ ...c, takes: c.takes.filter((t) => t.id === c.active) }))
		}));
	return { tracks };
}

function lostCheck(
	p: Pick<Project, 'tracks'>,
	lost: readonly string[]
): Extract<Check, { type: 'lost' }> | null {
	const found = p.tracks.flatMap((track) =>
		track.clips
			.filter((c) => c.takes.some((t) => t.assetId !== null && lost.includes(t.assetId)))
			.map((c) => ({ trackId: track.id, clipId: c.id }))
	);
	if (!found.length) return null;
	return {
		type: 'lost',
		trackIds: [...new Set(found.map((f) => f.trackId))],
		clipId: found[0].clipId
	};
}

/** Whether a clip that belongs to no section, or to another one, plays in a section. */
function playsFree(p: Project): (sectionId: string) => boolean {
	const starts = sectionStarts(p);
	const spans = p.tracks
		.flatMap((t) => t.clips)
		.filter((c) => c.active !== null)
		.flatMap((c) => {
			const from = clipStart(p, c);
			return from === null ? [] : [{ from, to: from + c.length, of: c.sectionId }];
		});
	return (id) => {
		const i = p.sections.findIndex((s) => s.id === id);
		return spans.some(
			(s) => s.of !== id && s.from < starts[i + 1] - SAME && s.to > starts[i] + SAME
		);
	};
}

/** The tab where it is put right. */
export function placeOf(check: Check): 'song' | 'stems' | 'levels' {
	switch (check.type) {
		case 'solo':
		case 'muted':
			return 'levels';
		case 'chordless':
			return 'song';
		default:
			return 'stems';
	}
}
