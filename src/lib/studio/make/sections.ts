// The sections of a project: adding, copying, moving, removing, resizing and splitting them, and
// changing the tempo and the meter, with the clips that belong to them. After any of these a clip
// lies inside its section. Clips without a section stand where they were put.
//
// The project given is never changed.

import {
	beatsPerBar,
	hashSection,
	isMadeFor,
	newId,
	sectionBeats,
	type Clip,
	type Meter,
	type Note,
	type Project,
	type Section,
	type SectionKind,
	type Song,
	type Take
} from '../model';
import { laterPart } from '../audio/take-notes';
import { chordsByBar, cutChords, fitChords, SAME, totalBeats } from '../theory/spans';
import { copyOf } from './jobs';
import { notesTo, retime, songHead, withFits } from './songs';
import { activeTake, addTrack, refillTo, takeBeats } from './takes';

/** The most bars one section may have; more is a slip of the hand. */
export const MOST_BARS = 64;

const wholeBars = (bars: number) => Math.min(MOST_BARS, Math.max(1, Math.round(bars) || 1));

/** Each clip of a section changed; what comes back empty is gone. Others stay the objects they were. */
function changeClips(p: Project, sectionId: string, change: (c: Clip) => Clip[]): Project {
	return {
		...p,
		tracks: p.tracks.map((t) =>
			t.clips.some((c) => c.sectionId === sectionId)
				? { ...t, clips: t.clips.flatMap((c) => (c.sectionId === sectionId ? change(c) : [c])) }
				: t
		)
	};
}

const insert = <T>(list: readonly T[], at: number, item: T): T[] => [
	...list.slice(0, at),
	item,
	...list.slice(at)
];

/** A place between sections: 0 before the first, the end when absent or beyond it. */
const placeAt = (p: Project, at = p.sections.length) =>
	Math.max(0, Math.min(p.sections.length, Math.round(at)));

// ------------------------------------------------------------------------------------ add, copy

/** A section of silence and no words, for `over` to fill. */
export function newSection(
	kind: SectionKind,
	bars: number,
	meter: Meter,
	over: Partial<Omit<Section, 'id' | 'kind' | 'bars'>> = {}
): Section {
	const n = wholeBars(bars);
	return {
		id: newId(),
		kind,
		bars: n,
		chords: [{ chord: '', beats: n * beatsPerBar(meter) }],
		lyrics: '',
		melody: [],
		strength: null,
		...over
	};
}

export function addSection(p: Project, section: Section, at?: number): Project {
	return { ...p, sections: insert(p.sections, placeAt(p, at), section) };
}

/** A take for another clip: the same sound or notes, under an id of its own. */
const copyTake = (t: Take): Take => ({
	...t,
	id: newId(),
	notes: t.notes.map((n) => ({ ...n }))
});

function copyClip(c: Clip, sectionId: string): Clip {
	const takes = c.takes.map(copyTake);
	const active = c.takes.findIndex((t) => t.id === c.active);
	return { ...c, id: newId(), sectionId, takes, active: takes[active]?.id ?? null };
}

/** A section once more with everything on it, right after itself or at a place. */
export function copySection(p: Project, id: string, at?: number): Project {
	const index = p.sections.findIndex((s) => s.id === id);
	if (index < 0) return p;
	const copy = { ...copyOf(p.sections[index]), id: newId() };
	return addSection(
		{
			...p,
			tracks: p.tracks.map((t) => {
				const own = t.clips.filter((c) => c.sectionId === id);
				return own.length
					? { ...t, clips: [...t.clips, ...own.map((c) => copyClip(c, copy.id))] }
					: t;
			})
		},
		copy,
		at ?? index + 1
	);
}

// ------------------------------------------------------------------------------------ move, remove

/** `to`: its index once it is there. Its clips go with it, as they are placed from its start. */
export function moveSection(p: Project, id: string, to: number): Project {
	const index = p.sections.findIndex((s) => s.id === id);
	if (index < 0) return p;
	const rest = p.sections.filter((s) => s.id !== id);
	const at = Math.max(0, Math.min(rest.length, Math.round(to)));
	return at === index ? p : { ...p, sections: insert(rest, at, p.sections[index]) };
}

/** Its clips go too. */
export function removeSection(p: Project, id: string): Project {
	if (!p.sections.some((s) => s.id === id)) return p;
	const rest = { ...p, sections: p.sections.filter((s) => s.id !== id) };
	return changeClips(rest, id, () => []);
}

/**
 * Sections that were deleted, from a state of the project that still has them: at their places among the
 * others, with their clips and all takes, and the songs those came from. A clip that is in the project,
 * as it was moved out of its section first, stays where it is.
 */
export function bringBack(p: Project, was: Project, ids: readonly string[]): Project {
	const gone = was.sections.filter(
		(s) => ids.includes(s.id) && !p.sections.some((x) => x.id === s.id)
	);
	if (!gone.length) return p;
	const sections = [...p.sections];
	for (const s of gone) {
		const before = was.sections.slice(0, was.sections.indexOf(s)).map((x) => x.id);
		sections.splice(sections.findLastIndex((x) => before.includes(x.id)) + 1, 0, s);
	}
	const here = new Set(p.tracks.flatMap((t) => t.clips.map((c) => c.id)));
	const missing = <T extends { id: string }>(now: readonly T[], then: readonly T[]): T[] => [
		...now,
		...then.filter((x) => !now.some((y) => y.id === x.id))
	];
	let next: Project = {
		...p,
		sections,
		assets: missing(p.assets, was.assets),
		songs: missing(p.songs, was.songs)
	};
	for (const track of was.tracks) {
		const clips = track.clips.filter(
			(c) => gone.some((s) => s.id === c.sectionId) && !here.has(c.id)
		);
		if (!clips.length) continue;
		next = next.tracks.some((t) => t.id === track.id)
			? {
					...next,
					tracks: next.tracks.map((t) =>
						t.id === track.id ? { ...t, clips: [...t.clips, ...clips] } : t
					)
				}
			: addTrack(next, { ...track, clips });
	}
	return next;
}

// ------------------------------------------------------------------------------------ resize

/** A section's first bars. Its words stay whole: nobody but the person knows which to leave out. */
export function shortened(s: Section, bars: number, meter: Meter): Section {
	if (bars >= s.bars) return s;
	const beats = bars * beatsPerBar(meter);
	return { ...s, bars, chords: cutChords(s.chords, 0, beats), melody: notesTo(s.melody, beats) };
}

/**
 * Every clip of a section after its beats have changed. A clip that was full is full again, as far as
 * its take has music for it; one that begins after the new end is gone.
 */
function refit(before: Project, after: Project, id: string): Project {
	const [was, is] = [before, after].map((p) => {
		const s = p.sections.find((section) => section.id === id)!;
		return sectionBeats(s, p.meter);
	});
	return changeClips(after, id, (c) => {
		if (c.start >= is - SAME) return [];
		const take = activeTake(c);
		const full = (p: Project, beats: number) =>
			Math.min(beats - c.start, take ? takeBeats(p, c, take) : Infinity);
		const over = Math.max(0, c.start + c.length - was);
		const filled = refillTo(c, was, full(before, was), full(after, is));
		const length = Math.min(filled, is + over - c.start);
		return [length === c.length ? c : { ...c, length }];
	});
}

/** More bars play its chords over again; fewer cut them, its tune and its clips. */
export function resizeSection(p: Project, id: string, bars: number): Project {
	const section = p.sections.find((s) => s.id === id);
	const n = wholeBars(bars);
	if (!section || section.bars === n) return p;
	const beats = n * beatsPerBar(p.meter);
	const sized = {
		...section,
		bars: n,
		chords: fitChords(section.chords, beats),
		melody: notesTo(section.melody, beats)
	};
	const sections = p.sections.map((s) => (s === section ? sized : s));
	return refit(p, { ...p, sections }, id);
}

// ------------------------------------------------------------------------------------ split

/** The words shared out by lines, as many to each part as it has bars. */
export function splitWords(lyrics: string, share: number): [string, string] {
	const lines = lyrics.split('\n');
	const sung = lines.filter((l) => l.trim()).length;
	let left = Math.round(sung * share);
	const at = lines.findIndex((l) => l.trim() && left-- === 0);
	return at < 0
		? [lyrics.trim(), '']
		: [lines.slice(0, at).join('\n').trim(), lines.slice(at).join('\n').trim()];
}

/**
 * A section in two at a bar line of it. A note held over the cut stays whole, in the first part: so
 * the parts of a song's record are together what a copy of the section has (stale.ts).
 */
function halves(s: Section, bar: number, meter: Meter, secondId: string): [Section, Section] {
	const cut = bar * beatsPerBar(meter);
	const [first, second] = splitWords(s.lyrics, bar / s.bars);
	return [
		{
			...s,
			bars: bar,
			chords: cutChords(s.chords, 0, cut),
			lyrics: first,
			melody: s.melody.filter((n) => n.start < cut - SAME)
		},
		{
			...s,
			id: secondId,
			bars: s.bars - bar,
			chords: cutChords(s.chords, cut, Math.max(cut, totalBeats(s.chords))),
			lyrics: second,
			melody: s.melody
				.filter((n) => n.start >= cut - SAME)
				.map((n) => ({ ...n, start: Math.max(0, n.start - cut) })),
			strength: s.strength && { ...s.strength }
		}
	];
}

/**
 * Two sections instead of one, the second from bar `bar` on (counted from 0). The clips are cut in
 * two where the section is, and nothing sounds different, but that a MIDI note held over the cut is
 * struck again. The songs' own records are split with it, so that either part can be made again in
 * place, and what was up to date still is.
 */
export function splitSection(p: Project, id: string, bar: number): Project {
	const index = p.sections.findIndex((s) => s.id === id);
	const section = p.sections[index];
	if (!section || !Number.isInteger(bar) || bar < 1 || bar >= section.bars) return p;
	const [whole, b] = halves(section, bar, p.meter, newId());
	const cut = bar * beatsPerBar(p.meter);
	// no longer than its section, as everywhere: it may stand before another one tomorrow
	const a = { ...whole, melody: notesTo(whole.melody, cut) };
	const [forA, forB] = [a, b].map((s) => {
		const hash = hashSection(p, s);
		return (t: Take): Take => (isMadeFor(p, section, t.madeFor) ? { ...t, madeFor: hash } : t);
	});
	const split = (c: Clip): Clip[] => {
		const end = c.start + c.length;
		if (end <= cut + SAME)
			return [{ ...c, length: Math.min(end, cut) - c.start, takes: c.takes.map(forA) }];
		if (c.start >= cut - SAME)
			return [
				{ ...c, sectionId: b.id, start: Math.max(0, c.start - cut), takes: c.takes.map(forB) }
			];
		const right = copyClip(c, b.id);
		return [
			{ ...c, length: cut - c.start, fadeOut: 0, takes: c.takes.map(forA) },
			{
				...right,
				start: 0,
				length: end - cut,
				fadeIn: 0,
				takes: right.takes.map((t) => forB(laterPart(t, cut - c.start, c.length, p.tempo)))
			}
		];
	};
	return {
		...changeClips(p, id, split),
		sections: [...p.sections.slice(0, index), a, b, ...p.sections.slice(index + 1)],
		songs: p.songs.map((song) => splitRecord(p, song, id, bar, b.id))
	};
}

function splitRecord(p: Project, song: Song, id: string, bar: number, secondId: string): Song {
	const index = song.sections.findIndex((s) => s.id === id);
	const meter = songHead(song)?.meter ?? p.meter;
	const section = song.sections[index];
	if (!section || bar >= section.bars || beatsPerBar(meter) !== beatsPerBar(p.meter)) return song;
	const parts = halves(section, bar, meter, secondId);
	return {
		...song,
		sections: [...song.sections.slice(0, index), ...parts, ...song.sections.slice(index + 1)]
	};
}

// ------------------------------------------------------------------------------------ tempo, meter

/**
 * Another tempo. What was made in the old one is stretched to it, songs and recordings alike, so
 * that everything stays in time; how well that sounds depends on how far it goes (stale.ts).
 */
export function setTempo(p: Project, tempo: number): Project {
	if (!(tempo > 0) || tempo === p.tempo) return p;
	const retake = (t: Take): Take => {
		const from = (t.from * p.tempo) / tempo;
		if (t.assetId === null) return { ...t, from };
		const fit = retime(t.fit ?? { offset: 0, rate: 1, confidence: 1 }, p.tempo, tempo);
		// what the model made keeps its fit, also one that changes nothing: correctFit() goes by it
		const plain =
			!('songId' in t.origin) &&
			fit.offset === 0 &&
			fit.confidence === 1 &&
			Math.abs(fit.rate - 1) < 1e-9;
		return { ...t, from, fit: plain ? null : fit };
	};
	return {
		...p,
		tempo,
		songs: p.songs.map((s) => withFits(s, (b) => retime(b.fit, p.tempo, tempo))),
		tracks: p.tracks.map((t) => ({
			...t,
			clips: t.clips.map((c) => ({ ...c, takes: c.takes.map(retake) }))
		}))
	};
}

/**
 * Another meter. Sections keep their bars, and each bar its chords and its tune, cut or held to its
 * new length: a note that lasts up to a bar line still does, or a tune sung without a break would have
 * one in every bar. Takes stay as they are: what the model made is out of date then (stale.ts).
 */
export function setMeter(p: Project, meter: Meter): Project {
	if (meter.beats === p.meter.beats && meter.unit === p.meter.unit) return p;
	const [was, is] = [p.meter, meter].map(beatsPerBar);
	const placeOf = (beat: number) => {
		const bar = Math.floor(beat / was + SAME);
		return { bar, within: Math.max(0, beat - bar * was) };
	};
	const moved = (beat: number) => {
		const { bar, within } = placeOf(beat);
		return bar * is + Math.min(within, is);
	};
	const rebarred = (notes: readonly Note[]): Note[] =>
		notes
			.filter((n) => placeOf(n.start).within < is - SAME)
			.map((n) => {
				const start = moved(n.start);
				return { ...n, start, length: moved(n.start + n.length) - start };
			});
	const sections = p.sections.map((s) => {
		const bars = chordsByBar(s.chords, was).map((row) => {
			const cut = cutChords(row, 0, is);
			const left = is - totalBeats(cut);
			const last = cut.pop();
			return last ? [...cut, { ...last, beats: last.beats + left }] : [];
		});
		return { ...s, chords: bars.flat(), melody: rebarred(s.melody) };
	});
	const next: Project = { ...p, meter: { ...meter }, sections };
	return p.sections.reduce((q, s) => refit(p, q, s.id), next);
}
