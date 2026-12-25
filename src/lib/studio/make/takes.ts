// Takes into the project: which track, which clip, and whether they are heard. New music is added
// beside what is there; what plays changes only where nothing did, or when the person asks for it.
// The project given is never changed, a new one is returned (undo keeps the old ones).

import {
	hashSection,
	isMadeFor,
	newId,
	secondsPerBeat,
	sectionBeats,
	sectionStarts,
	STEM_KINDS,
	styleTags,
	type Clip,
	type Fit,
	type Outcome,
	type Project,
	type Section,
	type Song,
	type StemKind,
	type Take,
	type TakeOrigin,
	type Track
} from '../model';
import { laterPart, refitNotes } from '../audio/take-notes';
import { SAME } from '../theory/spans';
import type { Made, StemSound } from './jobs';
import { gainCleaned, gainWith } from './levels';
import {
	beatAt,
	beatOfTake,
	beatsIn,
	fitAt,
	NEAR,
	notesTo,
	placeInSong,
	retime,
	sameFit,
	songOf,
	songStarts,
	withFits,
	type SongBeat
} from './songs';

// ------------------------------------------------------------------------------------ tracks

/** The words for one instrument alone, where the person has none of their own yet. */
const SOLO_STYLES: Record<StemKind, string> = {
	vocals: 'a cappella vocal, no accompaniment',
	drums: 'solo drum kit, drums only',
	bass: 'solo electric bass',
	guitar: 'solo electric guitar',
	piano: 'solo acoustic piano',
	keys: 'solo synthesizer',
	strings: 'solo violin',
	lead: 'solo lead guitar',
	other: 'solo synthesizer',
	recording: ''
};

/** What a style calls its singer: "warm male vocal". */
const SINGER = /\b(vocals?|voices?|singers?|singing|rap(per)?)\b/i;

/** Words of a style that tell which of an instrument's kind it is. */
const INSTRUMENTS: Partial<Record<StemKind, RegExp>> = {
	bass: /\bbass\b/i,
	guitar: /\bguitars?\b/i,
	piano: /\bpiano\b/i,
	keys: /\b(synths?|synthesi[sz]ers?|organ|keyboards?|rhodes)\b(?!-)/i,
	strings: /\b(strings|violins?|violas?|cellos?|fiddle)\b/i
};

/** Whether a tag speaks of a thing, and not of there being none: "no vocals", "vocal-free". */
function speaksOf(tag: string, thing: RegExp): boolean {
	const at = tag.search(thing);
	return (
		at >= 0 && !/\b(no|not|non|without|zero)\b/i.test(tag.slice(0, at)) && !/-free\b/i.test(tag)
	);
}

/** The style for making an instrument alone, with what the song's own style says of it. */
export function soloStyle(kind: StemKind, songStyle: string): string {
	const tags = styleTags(songStyle);
	if (kind === 'vocals') {
		const singer = tags.find((tag) => speaksOf(tag, SINGER) && !/\bbacking\b/i.test(tag));
		return singer
			? `${singer.replace(SINGER, 'a cappella $&')}, no accompaniment`
			: SOLO_STYLES.vocals;
	}
	// "drum and bass" is no bass, a bass guitar no guitar
	const not = kind === 'bass' ? /\b(and|drums?|solo)\b|[&'’]/i : /\b(and|bass|solo)\b|[&'’]/i;
	const instrument = INSTRUMENTS[kind];
	const named = instrument && tags.find((tag) => speaksOf(tag, instrument) && !not.test(tag));
	return named ? `solo ${named}` : SOLO_STYLES[kind];
}

/** The style a track's instrument is made alone with: its own words, or without any its kind's. */
export const ownStyle = (track: Pick<Track, 'kind' | 'style'>, songStyle: string): string =>
	track.style.trim() || soloStyle(track.kind, songStyle);

/** A track with nothing on it. An empty name stands for its kind's, in the reader's language. */
export function newTrack(kind: StemKind, songStyle: string, name = ''): Track {
	return {
		id: newId(),
		name,
		kind,
		style: soloStyle(kind, songStyle),
		clips: [],
		level: 0,
		pan: 0,
		mute: false,
		solo: false
	};
}

/** Puts a track in its place: the order of STEM_KINDS, behind those of its own kind. */
export function addTrack(p: Project, track: Track): Project {
	const rank = (t: Track) => STEM_KINDS.indexOf(t.kind);
	const at = p.tracks.findIndex((t) => rank(t) > rank(track));
	const tracks = [...p.tracks];
	tracks.splice(at < 0 ? tracks.length : at, 0, track);
	return { ...p, tracks };
}

const isFromBand = (t: Take) => t.origin.type === 'split';

/** The track the band's stems of a kind go to: the one that has some, else the first of its kind. */
function bandTrack(p: Project, kind: StemKind): Track | null {
	const same = p.tracks.filter((t) => t.kind === kind);
	return same.find((t) => t.clips.some((c) => c.takes.some(isFromBand))) ?? same[0] ?? null;
}

/** The track an instrument made alone goes to; null: it gets a new one. */
export const soloTrack = (p: Project, kind: StemKind, trackId?: string): Track | null =>
	p.tracks.find((t) => t.id === trackId) ?? p.tracks.find((t) => t.kind === kind) ?? null;

// ------------------------------------------------------------------------------------ choosing

export const activeTake = (c: Clip): Take | null => c.takes.find((t) => t.id === c.active) ?? null;

/** Which take plays on which clip, as one text: what else is in the lists makes no difference to it. */
export const whatPlays = (p: Project): string =>
	p.tracks
		.flatMap((t) => t.clips)
		.filter((c) => c.active !== null)
		.map((c) => `${c.id}:${c.active}`)
		.join();

/** Quarter notes of sound a take has from its clip's start on. */
function soundBeats(p: Project, take: Take): number {
	const asset = p.assets.find((a) => a.id === take.assetId);
	// notes end where they end; what follows them is silence
	if (!asset) return Infinity;
	const { offset, rate } = take.fit ?? { offset: 0, rate: 1 };
	return ((asset.frames / asset.sampleRate - offset) / rate - take.from) / secondsPerBeat(p.tempo);
}

/**
 * Quarter notes a song may stop before its last bar is over and still be whole: the last chord has
 * died away. What stops sooner was cut short, by the limit of the request or by the model.
 */
const DIED_AWAY = 1;

/**
 * Quarter notes a take has for its clip, from the clip's start: the section it plays ends somewhere
 * in its song, and so does the song. 0: nothing.
 */
export function takeBeats(p: Project, clip: Clip, take: Take): number {
	const sound = soundBeats(p, take);
	const song = songOf(p.songs, take);
	const place = song && placeInSong(song, clip, take, p);
	if (!place) return Math.max(0, sound);
	const asked = place.ends.at(-1)! - (clip.sectionId === null ? 0 : clip.start);
	return sound > asked - DIED_AWAY ? asked : Math.max(0, sound);
}

/** How long a clip can be: to the end of its section, and of what its take has for it. */
function fullLength(p: Project, clip: Clip, take: Take | null, section: number): number {
	return Math.min(section - clip.start, take ? takeBeats(p, clip, take) : Infinity);
}

/**
 * The clip's length when what it can hold changes: one that was full is full again, one the person
 * made shorter stays as it is while there is room for it.
 */
export function refill(length: number, before: number, now: number): number {
	const next = length >= before - SAME ? now : Math.min(length, now);
	return next > SAME ? next : length;
}

/** The same for a clip in a section that ends at `end`: what the person let reach over it stays. */
export function refillTo(clip: Clip, end: number, before: number, now: number): number {
	const over = Math.max(0, clip.start + clip.length - end);
	return over > SAME
		? refill(clip.length - over, before, now) + over
		: refill(clip.length, before, now);
}

/**
 * The clip playing another of its takes, or none. Silence lasts as long as its section: a clip that
 * was full is full of it, or the next take would be held to the length of the last one.
 */
function withActive(p: Project, clip: Clip, takeId: string | null): Clip {
	if (clip.active === takeId) return clip;
	const section = p.sections.find((s) => s.id === clip.sectionId);
	const chosen = { ...clip, active: takeId };
	if (!section) return chosen;
	const beats = sectionBeats(section, p.meter);
	const [before, now] = [clip, chosen].map((c) => fullLength(p, c, activeTake(c), beats));
	return { ...chosen, length: refillTo(clip, beats, before, now) };
}

const mapClips = (p: Project, change: (c: Clip, t: Track) => Clip): Project => ({
	...p,
	tracks: p.tracks.map((t) => {
		const clips = t.clips.map((c) => change(c, t));
		return clips.some((c, i) => c !== t.clips[i]) ? { ...t, clips } : t;
	})
});

/**
 * The person's choice of a take for a clip; null: silence. `gain`: the clip's from then on, of
 * gainFor() in levels.ts, so that a part made alone is as loud as the one before it.
 */
export function chooseTake(
	p: Project,
	clipId: string,
	takeId: string | null,
	gain?: number
): Project {
	return mapClips(p, (c) => {
		if (c.id !== clipId || (takeId !== null && !c.takes.some((t) => t.id === takeId))) return c;
		const chosen = withActive(p, c, takeId);
		return gain === undefined || gain === chosen.gain ? chosen : { ...chosen, gain };
	});
}

/** Sections in which such a take plays. */
function sectionsWith(p: Project, test: (t: Take) => boolean): Set<string> {
	const out = new Set<string>();
	for (const c of p.tracks.flatMap((t) => t.clips)) {
		const take = activeTake(c);
		if (take && test(take) && c.sectionId !== null) out.add(c.sectionId);
	}
	return out;
}

/**
 * The person's choice of a song of the band for some sections, or for all: its stems play, those of
 * other songs don't, also where this one has none (four stems and six divide the music differently).
 * Recordings, parts made alone and imports stay, where they were chosen.
 */
export function useSong(p: Project, songId: string, sectionIds?: readonly string[]): Project {
	const has = new Set(
		p.tracks
			.flatMap((t) => t.clips)
			.filter((c) => c.takes.some((t) => isFromBand(t) && songOf(p.songs, t)?.id === songId))
			.map((c) => c.sectionId)
	);
	return mapClips(p, (c) => {
		if (c.sectionId === null || !has.has(c.sectionId)) return c;
		if (sectionIds && !sectionIds.includes(c.sectionId)) return c;
		const now = activeTake(c);
		if (now && !isFromBand(now)) return c;
		// the newest, if it was split more than once
		const own = c.takes.findLast((t) => t.origin.type === 'split' && t.origin.songId === songId);
		return own ? withActive(p, c, own.id) : now ? withActive(p, c, null) : c;
	});
}

/** Where an instrument made alone has a take: on every clip it was made for, or in some sections. */
export function soloTakes(
	p: Project,
	songId: string,
	sectionIds?: readonly string[]
): { clip: Clip; take: Take }[] {
	return p.tracks
		.flatMap((t) => t.clips)
		.flatMap((clip) => {
			if (sectionIds && !(clip.sectionId !== null && sectionIds.includes(clip.sectionId)))
				return [];
			const take = clip.takes.findLast((t) => t.origin.type === 'solo' && isOf(t, songId));
			return take ? [{ clip, take }] : [];
		});
}

/** Of the songs one job made, the one to hear first: what was chosen of them, else the first. */
export const songToHear = (p: Project, songIds: readonly string[]): string | undefined =>
	songIds.find((id) => sectionsWith(p, (t) => isOf(t, id)).size) ?? songIds[0];

/** What putting a song's fit right by hand, from one to another, does to a fit that goes with it. */
const putRight =
	(was: Fit, is: Fit) =>
	(f: Fit): Fit => ({
		offset: f.offset + is.offset - was.offset,
		rate: (f.rate * is.rate) / was.rate,
		confidence: 1
	});

/**
 * Where a song's beats are, set by hand. All that was cut from it moves along, and so do the songs
 * it was made from and those made from it: they are one performance but for what was made again.
 * `beat`: only the part of the song around this beat of it, as a start that was made again keeps time
 * by itself. The fit is that part's then: fitAt() has the one it was.
 */
export function correctFit(
	p: Project,
	songId: string,
	{ offset, rate }: Pick<Fit, 'offset' | 'rate'>,
	beat?: number
): Project {
	const song = p.songs.find((s) => s.id === songId);
	if (!song || !(rate > 0)) return p;
	const root = (s: Song): string => {
		// a project file may have anything in it, a circle too
		const seen = new Set([s.id]);
		let id = s.id;
		for (let next = s.parentId; next !== null && !seen.has(next);) {
			seen.add((id = next));
			next = p.songs.find((x) => x.id === id)?.parentId ?? null;
		}
		return id;
	};
	const keyOf = (s: Song, b: SongBeat) => b.id ?? root(s);
	const parts = beat === undefined ? beatsIn(song) : [beatAt(song, beat)];
	const keys = new Set(parts.map((b) => keyOf(song, b)));
	const has = (s: Song, b: SongBeat) => keys.has(keyOf(s, b));
	const was = beat === undefined ? song.fit : parts[0].fit;
	const moved = putRight(was, { offset, rate, confidence: 1 });
	const own = (t: Take) => {
		const s = songOf(p.songs, t);
		return s !== null && t.fit !== null && has(s, beatAt(s, beatOfTake(s, t, p.tempo)));
	};
	const refitted = (t: Take): Take => {
		const fit = moved(t.fit!);
		// what was found in its sound stays on what was heard
		return { ...t, fit, notes: refitNotes(t.notes, t.fit, fit, p.tempo) };
	};
	const fixed = mapClips(p, (c) =>
		c.takes.some(own) ? { ...c, takes: c.takes.map((t) => (own(t) ? refitted(t) : t)) } : c
	);
	return {
		...fixed,
		songs: p.songs.map((s) =>
			beatsIn(s).some((b) => has(s, b)) ? withFits(s, (b) => (has(s, b) ? moved(b.fit) : b.fit)) : s
		)
	};
}

// ------------------------------------------------------------------------------------ placing

/**
 * What was made, as the project has it by now. A job knows its song as it was: since then the tempo
 * may be another one, the person may have put the song's beats right (or its parent's, where it is
 * new: the two are one performance) and split a section of it.
 */
function asOfNow(p: Project, made: Made): Pick<Made, 'song' | 'made' | 'madeFor' | 'stems'> {
	const known = p.songs.find((s) => s.id === made.song.id);
	if (known) return { song: known, ...partsOfNow(p, made, known) };
	const parent = p.songs.find((s) => s.id === made.song.parentId);
	const song = withFits(made.song, ({ id, fit }) => {
		const retimed = (f: Fit) => retime(f, made.tempo, p.tempo);
		const [was, is] = [made.parent, parent].map(
			(s) => s && beatsIn(s).find((b) => b.id === id)?.fit
		);
		return was && is && !sameFit(retimed(was), is)
			? putRight(retimed(was), is)(retimed(fit))
			: retimed(fit);
	});
	return { ...made, song };
}

/**
 * What is kept for each of a song's sections, now that the project may have split some: which are
 * new, what for, and how loud each sound is in them.
 */
function partsOfNow(
	p: Project,
	{ song, made, madeFor, stems }: Made,
	known: Song
): Pick<Made, 'made' | 'madeFor' | 'stems'> {
	if (known.sections.length === song.sections.length) return { made, madeFor, stems };
	const [was, is] = [song, known].map((s) => songStarts(s, p.meter).slice(0, -1));
	/** For each section of today the one it is of. */
	const of = is.map((start) => was.findLastIndex((at) => at <= start + NEAR));
	return {
		made: { first: of.indexOf(made.first), last: of.lastIndexOf(made.last) },
		madeFor: known.sections.map((part, i) => {
			const old = madeFor[of[i]];
			const whole = song.sections[of[i]];
			// a part is up to date where the whole was, as splitSection() has it: the song's record keeps
			// a note held over the cut whole, the project doesn't
			if (part.bars >= whole.bars || !isMadeFor(p, whole, old)) return old;
			const goesOn = of[i + 1] === of[i];
			const melody = goesOn ? notesTo(part.melody, sectionBeats(part, p.meter)) : part.melody;
			return hashSection(p, { ...part, melody });
		}),
		stems: stems.map((s) =>
			s.levels ? { ...s, levels: of.map((index) => s.levels![index] ?? null) } : s
		)
	};
}

export interface PlaceOptions {
	/** The track for an instrument made alone; without it the first of its kind, or a new one. */
	trackId?: string;
	/** The person asked to hear it: it plays wherever it was made for. */
	use?: boolean;
	/** It starts to play nowhere, not even where nothing does: it is there to be chosen. */
	hold?: boolean;
	/**
	 * The other songs of the same job. A clip that has a take of one is where all of them go, wherever
	 * the person has moved it since: else its takes would end up in two places.
	 */
	siblings?: readonly string[];
	/** Ids for what is new, so that the same thing has the same one in every state it is put into. */
	ids?: Ids;
}

export type Ids = (what: string) => string;

/** One and the same id for the same thing, whenever it is asked for. */
export function sameIds(): Ids {
	const known = new Map<string, string>();
	return (what) => {
		const id = known.get(what) ?? newId();
		known.set(what, id);
		return id;
	};
}

/** Another id where the project has that one already: a clip that was moved into another section. */
function unused(p: Project, ids: Ids): Ids {
	const taken = new Set(
		p.tracks.flatMap((t) => [t.id, ...t.clips.flatMap((c) => [c.id, ...c.takes.map((x) => x.id)])])
	);
	return (what) => {
		const id = ids(what);
		return taken.has(id) ? newId() : id;
	};
}

/**
 * Adds a song, its sounds and a take on every clip of the sections it was made for. Clips and tracks
 * that are missing are made; a section that is gone gets nothing. The takes play where nothing did:
 * the band's in sections without a band, an instrument's in empty clips.
 *
 * The same song may come again: once it is split, split with another model, or cleaned. Then its
 * new sounds take the place of its old ones, heard where those were. What the person has done to
 * the song meanwhile holds for them too.
 */
export function placeMade(p: Project, made: Made, options: PlaceOptions = {}): Project {
	const now = asOfNow(p, made);
	const { song, stems } = now;
	const known = new Set(p.assets.map((a) => a.id));
	const next: Project = {
		...p,
		assets: [...p.assets, ...made.assets.filter((a) => !known.has(a.id))],
		songs: p.songs.includes(song) ? p.songs : [...p.songs, song]
	};
	if (!stems.length) return next;
	const sections = song.sections.slice(now.made.first, now.made.last + 1).map((s) => s.id);
	const heard = sectionsWith(p, (t) => isOf(t, song.id));
	const banded = sectionsWith(p, isFromBand);
	const how = { ...options, ids: unused(p, options.ids ?? newId) };
	const placed = stems.reduce(
		(q, stem) =>
			placeStem(q, now, stem, how, (id) =>
				song.kind === 'solo' ? true : heard.has(id) || !banded.has(id)
			),
		next
	);
	const done = withoutOld(placed, song.id, sections, new Set(stems.map((s) => s.asset.id)));
	const { use, hold } = options;
	return use && !hold && song.kind === 'band' ? useSong(done, song.id, sections) : done;
}

/** What was heard of a song after it was placed, into the project's record of it. */
export function setOutcome(p: Project, songId: string, outcome: Outcome): Project {
	const known = p.songs.some((s) => s.id === songId);
	return known ? { ...p, songs: p.songs.map((s) => (s.id === songId ? { ...s, outcome } : s)) } : p;
}

/** Whether a take was made from a song. */
const isOf = (t: Take, songId: string) =>
	(t.origin.type === 'split' || t.origin.type === 'solo') && t.origin.songId === songId;

/** Takes of a song in these sections whose sound is not one of its present ones: they go. */
function withoutOld(
	p: Project,
	songId: string,
	sectionIds: readonly string[],
	sounds: ReadonlySet<string | null>
): Project {
	const old = (c: Clip, t: Take) =>
		c.sectionId !== null &&
		sectionIds.includes(c.sectionId) &&
		isOf(t, songId) &&
		!sounds.has(t.assetId);
	return {
		...p,
		tracks: p.tracks.map((track) =>
			track.clips.some((c) => c.takes.some((t) => old(c, t)))
				? {
						...track,
						clips: track.clips.flatMap((c) => {
							const takes = c.takes.filter((t) => !old(c, t));
							if (takes.length === c.takes.length) return [c];
							if (!takes.length) return [];
							const stays = takes.some((t) => t.id === c.active);
							return [{ ...(stays ? c : withActive(p, c, null)), takes }];
						})
					}
				: track
		)
	};
}

function placeStem(
	p: Project,
	{ song, made, madeFor }: Pick<Made, 'song' | 'made' | 'madeFor'>,
	stem: StemSound,
	{ trackId, use = false, hold = false, siblings = [], ids }: PlaceOptions & { ids: Ids },
	/** Whether a section's empty clips may start to play. */
	mayPlay: (sectionId: string) => boolean
): Project {
	const solo = song.kind === 'solo';
	const found = solo ? soloTrack(p, stem.kind, trackId) : bandTrack(p, stem.kind);
	const track = found ?? {
		...newTrack(stem.kind, p.style),
		id: trackId ?? ids(`track ${stem.kind}`)
	};
	// the words it was made with, or its first take would be out of date (stale.ts)
	if (!found && solo) track.style = styleTags(song.request.style).join(', ');
	const starts = songStarts(song, p.meter);
	const origin: TakeOrigin = !solo
		? { type: 'split', songId: song.id }
		: // the song keeps the sound as it was made: another one is what the splitter left of it
			{ type: 'solo', songId: song.id, ...(stem.asset.id !== song.assetId && { cleaned: true }) };
	let clips = track.clips;
	for (let i = made.first; i <= made.last; i++) {
		const section = p.sections.find((s) => s.id === song.sections[i].id);
		const away = movedAway(clips, siblings, starts[i], starts[i + 1], section, p);
		if (!section && !away) continue;
		const beats = section ? sectionBeats(section, p.meter) : away!.clip.length;
		if (section && !away) clips = clips.flatMap((c) => settle(p, section, c, ids));
		const own = away ? [away.clip] : clips.filter((c) => c.sectionId === section!.id);
		/** What plays on the same bars and belongs to no section, counted from this one's start. */
		const loose = section
			? clips
					.filter((c) => c.sectionId === null)
					.map((c) => ({ ...c, start: c.start - starting(p, section) }))
			: [];
		const levels = stem.levels?.[i] ?? null;
		const fit = fitAt(song, starts[i]);
		/** This song's place on a clip, whichever of its splits had it. */
		const before = (c: Clip) => c.takes.findLast((t) => isOf(t, song.id));
		const takeFor = (c: Clip): Take => ({
			id: ids(`take ${song.id} ${stem.kind} ${c.id}`),
			createdAt: song.createdAt,
			notes: [],
			kept: false,
			...before(c),
			origin,
			assetId: stem.asset.id,
			from: away?.from ?? (starts[i] + c.start) * secondsPerBeat(p.tempo),
			fit: { ...fit, offset: fit.offset - stem.from },
			madeFor: madeFor[i]
		});
		let targets = away ? [away.clip] : musicClips({ clips }, section!, p.meter);
		if (section && !targets.length) {
			targets = [
				{ ...newClip(section, beats), id: ids(`clip ${song.id} ${stem.kind} ${section.id}`) }
			];
			clips = [...clips, ...targets];
		}
		// a song that was cut short has nothing for its last sections, or not a beat
		const without = targets.filter(
			(c) => takeBeats(p, c, takeFor(c)) < Math.min(DIED_AWAY, c.length)
		);
		clips = clips.filter((c) => !without.includes(c) || own.includes(c));
		clips = clips.map((c) => {
			if (!targets.includes(c) || without.includes(c)) return c;
			const old = before(c);
			const take = takeFor(c);
			const takes = old ? c.takes.map((t) => (t === old ? take : t)) : [...c.takes, take];
			const added = { ...c, takes };
			const silent = [...own, ...loose].every(
				(o) => o.active === null || (o !== c && !overlap(o, c))
			);
			const free = silent && !old && (!section || mayPlay(section.id));
			const plays = !hold && ((solo && use) || free);
			// the same take again: only when it comes back cleaned is it another sound than its gain is for
			if (c.active === take.id)
				return levels && old?.assetId === song.assetId && take.assetId !== song.assetId
					? { ...added, gain: gainCleaned(c.gain, levels) }
					: added;
			if (!plays) return added;
			const playing = withActive(p, added, take.id);
			return levels ? { ...playing, gain: gainWith(c, levels) } : playing;
		});
	}
	const placed = { ...track, clips };
	// every section it was for is gone
	if (!found && !clips.length) return p;
	return found
		? { ...p, tracks: p.tracks.map((t) => (t === found ? placed : t)) }
		: addTrack(p, placed);
}

const starting = (p: Project, section: Section) => sectionStarts(p)[p.sections.indexOf(section)];

/** The clip that has a take of the same job for this section, once it stands somewhere else. */
function movedAway(
	clips: readonly Clip[],
	siblings: readonly string[],
	/** The section in the job's songs, in quarter notes: they all have the same sections. */
	from: number,
	to: number,
	section: Section | undefined,
	p: Project
): { clip: Clip; from: number } | null {
	const beat = secondsPerBeat(p.tempo);
	const found = clips.flatMap((clip) => {
		const take = clip.takes.find(
			(t) =>
				siblings.some((id) => isOf(t, id)) &&
				t.from / beat > from - clip.length + SAME &&
				t.from / beat < to - SAME
		);
		return take ? [{ clip, from: take.from }] : [];
	});
	// one at home is found as every other clip of the section is, and keeps to its bars
	return found.some(({ clip }) => clip.sectionId === section?.id) ? null : (found[0] ?? null);
}

/**
 * A clip that stands by itself, as part of the section that new music comes for, if it covers it: the
 * takes go into it, or two clips would play on the same bars. Where it is longer than that it is cut
 * at the section's ends, which changes nothing that is heard. One with recordings or files alone is
 * not cut: they are one performance.
 */
function settle(p: Project, section: Section, clip: Clip, ids: Ids): Clip[] {
	if (clip.sectionId !== null) return [clip];
	const from = starting(p, section);
	const to = from + sectionBeats(section, p.meter);
	const end = clip.start + clip.length;
	const shared = Math.min(end, to) - Math.max(clip.start, from);
	const own = { ...clip, sectionId: section.id, start: clip.start - from };
	const mostly = shared > (to - from) / 2 && shared > clip.length / 2;
	if (mostly && takesMusic(own, to - from)) return [own];
	const isMade = clip.takes.some((t) => t.origin.type === 'split' || t.origin.type === 'solo');
	if (!isMade || shared < to - from - SAME) return [clip];
	const part = (a: number, b: number, what: string | null): Clip => {
		const takes = clip.takes.map((t) => ({
			...laterPart(t, a - clip.start, clip.length, p.tempo),
			...(what && { id: ids(`${what} ${t.id}`) })
		}));
		return {
			...clip,
			...(what && { id: ids(`${what} ${clip.id}`) }),
			start: a,
			length: b - a,
			takes,
			active: takes[clip.takes.findIndex((t) => t.id === clip.active)]?.id ?? null,
			fadeIn: a > clip.start + SAME ? 0 : clip.fadeIn,
			fadeOut: b < end - SAME ? 0 : clip.fadeOut
		};
	};
	return [
		...(from > clip.start + SAME ? [part(clip.start, from, 'before')] : []),
		{
			...part(Math.max(from, clip.start), Math.min(to, end), null),
			sectionId: section.id,
			start: 0
		},
		...(end > to + SAME ? [part(to, end, 'after')] : [])
	];
}

/** The clips of a section on a track that new music goes to. */
export function musicClips(
	{ clips }: Pick<Track, 'clips'>,
	section: Section,
	meter: Project['meter']
): Clip[] {
	const beats = sectionBeats(section, meter);
	return clips.filter((c) => c.sectionId === section.id && takesMusic(c, beats));
}

/** Whether a clip is one for the model's music: it has some, or it is as long as its section. */
function takesMusic(c: Clip, beats: number): boolean {
	return (
		c.takes.some((t) => t.origin.type === 'split' || t.origin.type === 'solo') ||
		(c.start <= SAME && c.start + c.length >= beats - SAME)
	);
}

const overlap = (a: Clip, b: Clip) =>
	a.start < b.start + b.length - SAME && b.start < a.start + a.length - SAME;

/** An empty clip at a section's start. */
export function newClip(section: Pick<Section, 'id'>, length: number): Clip {
	return {
		id: newId(),
		sectionId: section.id,
		start: 0,
		length,
		takes: [],
		active: null,
		gain: 0,
		fadeIn: 0,
		fadeOut: 0
	};
}
