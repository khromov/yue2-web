// Sounds and notes that come from outside into the project: a recording's rounds as takes, a
// file as a clip, a MIDI file's tracks as clips or as tunes. Pure: the sounds are stored already.

import {
	beatsPerBar,
	newId,
	secondsPerBeat,
	sectionBeats,
	sectionStarts,
	type Asset,
	type Clip,
	type Fit,
	type Note,
	type Project,
	type StemKind,
	type Take
} from '../model';
import type { InstrumentId } from '../audio/instruments';
import type { MidiTrack } from '../audio/midi';
import type { Round } from '../audio/recording';
import { oneVoice } from '../analysis/quantise';
import { retime } from '../make/songs';
import { addTrack, newClip, newTrack, takeBeats, type Ids } from '../make/takes';
import { SAME } from '../theory/spans';
import { anchor, changeClip, notesWithin, setMelody, wholeBeats } from './edits';

export interface Placed {
	project: Project;
	trackId: string;
	/** Those that got something, in the song's order. */
	clipIds: string[];
	takeIds: string[];
}

/** The track named, or a new one of a kind. */
function onTrack(
	p: Project,
	{ trackId, kind }: { trackId?: string | null; kind: StemKind },
	name = ''
): { project: Project; trackId: string } {
	if (p.tracks.some((t) => t.id === trackId)) return { project: p, trackId: trackId! };
	const track = newTrack(kind, p.style, name);
	return { project: addTrack(p, track), trackId: track.id };
}

const withClip = (p: Project, trackId: string, clip: Clip): Project => ({
	...p,
	tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, clips: [...t.clips, clip] } : t))
});

const withAsset = (p: Project, asset: Asset): Project =>
	p.assets.some((a) => a.id === asset.id) ? p : { ...p, assets: [...p.assets, asset] };

const AS_IT_IS: Fit = { offset: 0, rate: 1, confidence: 1 };

/** Less than this of a section is where somebody came in early or stopped late, quarter notes. */
const SCRAP = 0.5;

interface SongPart {
	/** null: behind the last one. */
	sectionId: string | null;
	/** Where it starts, and the part of the stretch in it, in quarter notes of the song. */
	zero: number;
	from: number;
	to: number;
}

/** A stretch of the song, in quarter notes, cut where sections begin; what follows the last by itself. */
function bySection(p: Project, from: number, to: number) {
	const starts = sectionStarts(p);
	const parts = p.sections.map((s, i): SongPart => ({
		sectionId: s.id,
		zero: starts[i],
		from: Math.max(from, starts[i]),
		to: Math.min(to, starts[i + 1])
	}));
	const end = starts[starts.length - 1];
	parts.push({ sectionId: null, zero: 0, from: Math.max(from, end), to });
	const some = parts.filter(isSome);
	const long = some.filter((part) => part.to - part.from >= SCRAP);
	return long.length ? long : some.slice(0, 1);
}

const isSome = (part: SongPart) => part.to - part.from > SAME;

/**
 * Where what was sung to a section of `then` goes now: into that section, as far as it still is as
 * long, and on into what was split off it since. That is told by its place, right behind it, and by
 * its bars, which the section no longer has. Nothing: those bars are gone.
 */
function placesNow(then: Project, p: Project, part: SongPart): SongPart[] {
	if (part.sectionId === null) return [part];
	const was = then.sections.find((s) => s.id === part.sectionId);
	const at = p.sections.findIndex((s) => s.id === part.sectionId);
	const found: SongPart[] = [];
	let { zero } = part;
	let bars = was?.bars ?? 0;
	for (const s of at < 0 ? [] : p.sections.slice(at)) {
		const isPart =
			s.kind === was?.kind && s.bars <= bars && !then.sections.some((old) => old.id === s.id);
		if (s.id !== part.sectionId && !isPart) break;
		const next = zero + Math.min(s.bars, bars) * beatsPerBar(then.meter);
		const to = Math.min(part.to, next, zero + sectionBeats(s, p.meter));
		found.push({ sectionId: s.id, zero, from: Math.max(part.from, zero), to });
		zero = next;
		bars -= s.bars;
	}
	return found.filter(isSome);
}

/** A clip from an earlier or to a later beat, each of its takes staying where it is. */
function widened(clip: Clip, from: number, to: number, tempo: number): Clip {
	const start = Math.min(clip.start, from);
	const earlier = clip.start - start;
	const length = Math.max(clip.start + clip.length, to) - start;
	if (!earlier && length === clip.length) return clip;
	const by = earlier * secondsPerBeat(tempo);
	return {
		...clip,
		start,
		length,
		takes: earlier ? clip.takes.map((t) => ({ ...t, from: t.from - by })) : clip.takes
	};
}

/**
 * A recording into a track: every round is a take, on a clip for each section it goes over, so
 * that what was sung to a section moves with it. On a clip that is there it is one more take,
 * and the newest is heard: that is what somebody records for. Of a loop's rounds the last is most
 * often the one it was stopped in: then the last whole one before it is heard. `then`: the project it
 * was sung to, where that may have been changed since. It goes where it would be now, had it been
 * there all the time (placesNow), and in time; a track that is gone comes back for it. `hold`: it is only
 * put there, and what is heard stays the same.
 */
export function placeRecording(
	p: Project,
	rounds: readonly Round[],
	asset: Asset,
	take: (round: Round) => Take,
	to: {
		trackId?: string | null;
		kind?: StemKind;
		then?: Project;
		hold?: boolean;
		ids?: Ids;
	} = {}
): Placed {
	const { then = p, kind = 'recording', hold = false, ids = newId } = to;
	const was = then.tracks.find((t) => t.id === to.trackId);
	const track = was ? { ...was, clips: [] } : { ...newTrack(kind, p.style), id: ids('track') };
	const isThere = p.tracks.some((t) => t.id === track.id);
	const on = {
		project: isThere ? withAsset(p, asset) : addTrack(withAsset(p, asset), track),
		trackId: track.id
	};
	const beat = secondsPerBeat(p.tempo);
	const clipIds = new Set<string>();
	const takeIds: string[] = [];
	let { project } = on;
	const inTime = (t: Take): Take =>
		then.tempo === p.tempo ? t : { ...t, fit: retime(AS_IT_IS, then.tempo, p.tempo) };
	for (const [nth, round] of rounds.entries()) {
		const sung = (round.from * then.tempo) / p.tempo;
		const parts = bySection(then, round.start, round.start + round.length);
		const now = parts.flatMap((part) => placesNow(then, p, part));
		// where none of its sections is left it isn't lost: it stands where it was sung
		const loose = (): SongPart[] => parts.map((part) => ({ ...part, sectionId: null, zero: 0 }));
		for (const part of now.some((s) => s.sectionId !== null) ? now : loose()) {
			const [from, end] = [part.from - part.zero, part.to - part.zero];
			const name = `${nth} ${part.sectionId} ${part.from}`;
			const made = { ...inTime(take(round)), id: ids(`take ${name}`) };
			takeIds.push(made.id);
			const track = project.tracks.find((t) => t.id === on.trackId)!;
			const there = track.clips
				.filter((c) => c.sectionId === part.sectionId)
				.map((clip) => ({
					clip,
					shared: Math.min(clip.start + clip.length, end) - Math.max(clip.start, from)
				}))
				.filter((c) => c.shared > SAME)
				.sort((a, b) => b.shared - a.shared)[0]?.clip;
			/** The take for a clip that starts at a beat of the section. */
			const takeFrom = (start: number): Take => ({
				...made,
				from: sung + (part.zero + start - round.start) * beat
			});
			if (there) {
				const clip = widened(there, from, end, p.tempo);
				const takes = [...clip.takes, takeFrom(clip.start)];
				const next = { ...clip, takes, active: hold ? clip.active : made.id };
				project = changeClip(project, there.id, () => [next]);
				clipIds.add(there.id);
			} else {
				const clip: Clip = {
					...newClip({ id: '' }, end - from),
					id: ids(`clip ${name}`),
					sectionId: part.sectionId,
					start: from,
					takes: [takeFrom(from)],
					active: hold ? null : made.id
				};
				project = withClip(project, on.trackId, clip);
				clipIds.add(clip.id);
			}
		}
	}
	for (const id of hold ? [] : clipIds)
		project = changeClip(project, id, (c) => [lastWhole(project, c, takeIds)]);
	return { project, trackId: on.trackId, clipIds: [...clipIds], takeIds };
}

/** A round that was stopped before this much of it is no whole one. */
const WHOLE = 0.75;

function lastWhole(p: Project, clip: Clip, takeIds: readonly string[]): Clip {
	const own = clip.takes.filter((t) => takeIds.includes(t.id));
	const isWhole = (t: Take) => takeBeats(p, clip, t) >= WHOLE * clip.length - SAME;
	return { ...clip, active: (own.findLast(isWhole) ?? own.at(-1))?.id ?? clip.active };
}

/** A sound file as a clip at a beat of the song, as long as it is. */
export function placeSound(
	p: Project,
	asset: Asset,
	{
		at,
		name,
		trackId,
		kind = 'other'
	}: { at: number; name: string } & Partial<{
		trackId: string | null;
		kind: StemKind;
	}>
): Placed {
	const on = onTrack(withAsset(p, asset), { trackId, kind }, name);
	const length = wholeBeats(asset.frames / asset.sampleRate / secondsPerBeat(p.tempo));
	const take: Take = {
		id: newId(),
		createdAt: Date.now(),
		origin: { type: 'import', name },
		assetId: asset.id,
		from: 0,
		fit: null,
		notes: [],
		madeFor: null,
		kept: false
	};
	const clip: Clip = {
		...newClip({ id: '' }, length),
		...anchor(p, at, length),
		takes: [take],
		active: take.id
	};
	return {
		project: withClip(on.project, on.trackId, clip),
		trackId: on.trackId,
		clipIds: [clip.id],
		takeIds: [take.id]
	};
}

/** Notes, in quarter notes from `at`, as a clip an instrument of the app plays. */
export function placeNotes(
	p: Project,
	notes: readonly Note[],
	o: { at: number; length?: number; instrument: InstrumentId; name?: string } & Partial<{
		trackId: string | null;
		kind: StemKind;
	}>
): Placed {
	const { at, instrument, name = '' } = o;
	const on = onTrack(p, { trackId: o.trackId, kind: o.kind ?? kindOf(instrument) }, name);
	const end = notes.reduce((e, n) => Math.max(e, n.start + n.length), 0);
	// to the next whole beat: what is copied after it stays in time
	const length = o.length ?? Math.max(1, Math.ceil(end - SAME));
	const take: Take = {
		id: newId(),
		createdAt: Date.now(),
		origin: { type: 'midi', name, instrument },
		assetId: null,
		from: 0,
		fit: null,
		notes: notes.map((n) => ({ ...n })),
		madeFor: null,
		kept: false
	};
	const clip: Clip = {
		...newClip({ id: '' }, length),
		...anchor(p, at, length),
		takes: [take],
		active: take.id
	};
	return {
		project: withClip(on.project, on.trackId, clip),
		trackId: on.trackId,
		clipIds: [clip.id],
		takeIds: [take.id]
	};
}

const KINDS: Record<InstrumentId, StemKind> = {
	piano: 'piano',
	'electric-piano': 'keys',
	guitar: 'guitar',
	bass: 'bass',
	pad: 'keys',
	strings: 'strings',
	lead: 'lead',
	drums: 'drums'
};
export const kindOf = (instrument: InstrumentId): StemKind => KINDS[instrument];

/**
 * A line as the tunes of the sections it goes over, from beat `at` of the song on. Sections it says
 * nothing in keep theirs. Of notes that sound together the higher stays: a tune is one voice.
 */
export function placeTune(p: Project, notes: readonly Note[], at: number): Project {
	const line = oneVoice(
		notes
			.map((n) => ({ ...n, start: n.start + at }))
			// of two at one moment oneVoice() keeps the later in the list
			.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
	);
	const starts = sectionStarts(p);
	return p.sections.reduce((q, s, i) => {
		const own = notesWithin(line, starts[i], starts[i] + sectionBeats(s, p.meter));
		return own.length ? setMelody(q, s.id, own) : q;
	}, p);
}

/** What becomes of a MIDI file's track. */
export type MidiPick =
	{ track: number; to: 'track'; trackId?: string | null } | { track: number; to: 'tune' };

/** Tracks of a MIDI file into the project, bar for bar from beat `at` on. */
export function placeMidi(
	p: Project,
	tracks: readonly MidiTrack[],
	picks: readonly MidiPick[],
	at: number
): { project: Project; placed: Placed[] } {
	let project = p;
	const placed: Placed[] = [];
	for (const pick of picks) {
		const track = tracks[pick.track];
		if (!track) continue;
		if (pick.to === 'tune') project = placeTune(project, track.notes, at);
		else {
			const { instrument, name, notes } = track;
			const one = placeNotes(project, notes, { at, instrument, name, trackId: pick.trackId });
			placed.push(one);
			project = one.project;
		}
	}
	return { project, placed };
}
