// Reading a project from outside: from the database, where another version of the app may have
// written it, or from a project file, where anybody may have. Field by field: what can't be read
// gets a default or is left out, noted in `problems`, and the rest of the project stays.
//
// Every object is put together as `Whole<T>`, so a field added to model.ts is a type error here
// until it is read too: without that, loading would silently drop it.

import { CODEC_SIZE, CONTEXT, VOCAB_SIZE } from '../../yue2/constants';
import type { Selection } from '../../yue2/pipeline';
import { defaultRequest, PRESETS, type GenerateRequest } from '../../yue2/request';
import {
	canonicalJson,
	defaultSelection,
	mergeSettings,
	validRequest,
	validSelection
} from '../../ui/settings';
import {
	newId,
	PROJECT_VERSION,
	SECTION_KINDS,
	STEM_KINDS,
	type Asset,
	type ChordSpan,
	type Clip,
	type Fit,
	type Meter,
	type Note,
	type Opening,
	type Outcome,
	type Project,
	type Section,
	type Song,
	type Strength,
	type TagStrength,
	type Take,
	type TakeOrigin,
	type Track
} from '../model';
import { strongIn } from '../make/strong-tags';
import { isId } from './assets';
import { WAV_RATE } from './wav';

type Raw = Record<string, unknown>;
type Whole<T> = { [K in keyof Required<T>]: T[K] };

export interface ParsedProject {
	project: Project;
	/** Where something could not be read as it was ("tracks[2].clips[0].gain"), at most 100. */
	problems: string[];
	/** A later version of the app wrote it: what this one doesn't know is not in `project`. */
	newer: boolean;
}

/** More than any project holds: the file is made to choke the app. */
export class TooManyItems extends Error {}

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

const MAX_PROBLEMS = 100;
/** Far more than a person writes into one field. */
const MAX_TEXT = 100_000;
/** Quarter notes and seconds, before and after the start: days. */
const FAR = 1e6;
/** Later than any clock says. A Date can't hold every number, nor a ZIP file one after 2107. */
export const LATEST = Date.UTC(2100, 0);

/**
 * What the larger things count for against `maxItems`, a note being 1: about how much more they
 * hold once every field they were given without has its default.
 */
const SONG = 50;
const PART = 10;

// ------------------------------------------------------------------------------------ versions

/** MIGRATIONS[n] turns the raw data of a version n project into version n + 1's. */
const MIGRATIONS: Record<number, (raw: Raw) => Raw> = {};

export function migrate(raw: Raw, steps = MIGRATIONS, to: number = PROJECT_VERSION): Raw {
	const version = typeof raw.version === 'number' && raw.version >= 1 ? raw.version : 1;
	for (let v = version; v < to; v++) raw = steps[v]?.(raw) ?? raw;
	return raw;
}

// ------------------------------------------------------------------------------------ fields

class Reader {
	readonly problems: string[] = [];
	constructor(private budget: number) {}

	bad(path: string) {
		if (this.problems.length < MAX_PROBLEMS) this.problems.push(path);
	}

	/** Out of range is brought into it, no number is `otherwise`. */
	number(v: unknown, path: string, otherwise: number, min: number, max: number): number {
		const read = typeof v === 'number' && !Number.isNaN(v) ? Math.max(min, Math.min(max, v)) : null;
		if (read === null || read !== v) this.bad(path);
		return read ?? otherwise;
	}

	/** For what is counted: a fraction is rounded. */
	whole(v: unknown, path: string, otherwise: number, min: number, max: number): number {
		const read = this.number(v, path, otherwise, min, max);
		if (!Number.isInteger(read)) this.bad(path);
		return Math.round(read);
	}

	date(v: unknown, path: string, otherwise = 0): number {
		return this.number(v, path, otherwise, 0, LATEST);
	}

	text(v: unknown, path: string, otherwise = '', max = MAX_TEXT): string {
		const read = typeof v === 'string' ? v.slice(0, max) : otherwise;
		if (read !== v) this.bad(path);
		return read;
	}

	flag(v: unknown, path: string): boolean {
		if (typeof v !== 'boolean') this.bad(path);
		return v === true;
	}

	oneOf<T>(v: unknown, path: string, known: readonly T[], otherwise: T): T {
		if ((known as readonly unknown[]).includes(v)) return v as T;
		this.bad(path);
		return otherwise;
	}

	/** An id of its own: a missing one, or one already in `taken`, gets a new one. */
	id(v: unknown, path: string, taken: Set<string>): string {
		const own = isId(v) && !taken.has(v);
		if (!own) this.bad(path);
		const id = own ? v : newId();
		taken.add(id);
		return id;
	}

	/** An id of something else. */
	ref(v: unknown, path: string): string | null {
		if (v === null || isId(v)) return v;
		this.bad(path);
		return null;
	}

	/** What `read` makes of an object, or null. */
	maybe<T>(v: unknown, path: string, read: (r: Reader, v: Raw, path: string) => T): T | null {
		if (isObject(v)) return read(this, v, path);
		if (v !== null) this.bad(path);
		return null;
	}

	/** The items that are objects and that `read` makes something of; each counts for `weight`. */
	list<T>(v: unknown, path: string, read: (raw: Raw, path: string) => T | null, weight = 1): T[] {
		if (!Array.isArray(v)) {
			this.bad(path);
			return [];
		}
		this.budget -= v.length * weight;
		if (this.budget < 0) throw new TooManyItems('The project has more in it than any song has.');
		return v.flatMap((raw: unknown, i) => {
			const at = `${path}[${i}]`;
			const item = isObject(raw) ? read(raw, at) : null;
			if (item === null) this.bad(at);
			return item === null ? [] : [item];
		});
	}

	/** Whole numbers below `end`, up to the first that isn't one. */
	codes(v: unknown, path: string, end: number): number[] {
		if (!Array.isArray(v)) {
			this.bad(path);
			return [];
		}
		const wrong = v.findIndex(
			(c, i) => !(Number.isInteger(c) && c >= 0 && c < end) || i >= CONTEXT
		);
		if (wrong < 0) return v.slice() as number[];
		this.bad(path);
		return v.slice(0, wrong) as number[];
	}
}

// ------------------------------------------------------------------------------------ song form

function readStrength(r: Reader, v: unknown, path: string): Strength {
	const { cfgScale, cfgLyrics } = PRESETS[0].values;
	const raw = isObject(v) ? v : {};
	return {
		style: r.number(raw.style, `${path}.style`, cfgScale, 0, 10),
		lyrics: r.number(raw.lyrics, `${path}.lyrics`, cfgLyrics ?? cfgScale, 0, 10)
	} satisfies Whole<Strength>;
}

/** Those of tags that are in the style line; most songs have none. */
function readStrongTags(r: Reader, v: unknown, path: string, style: string): TagStrength[] {
	if (v === undefined) return [];
	const read = r.list(v, path, (raw, at) =>
		typeof raw.tag === 'string'
			? ({
					tag: raw.tag,
					weight: r.oneOf(raw.weight, `${at}.weight`, [1, 2] as const, 1)
				} satisfies Whole<TagStrength>)
			: null
	);
	const strong = strongIn(style, read);
	if (strong.length < read.length) r.bad(path);
	return strong;
}

function readNote(r: Reader, raw: Raw, path: string): Note | null {
	// Where, how long and which are the note: without one of them there is none
	for (const key of ['start', 'length', 'pitch']) if (!Number.isFinite(raw[key])) return null;
	return {
		start: r.number(raw.start, `${path}.start`, 0, -FAR, FAR),
		length: r.number(raw.length, `${path}.length`, 0, 0, FAR),
		pitch: r.whole(raw.pitch, `${path}.pitch`, 60, 0, 127),
		velocity: r.number(raw.velocity, `${path}.velocity`, 0.8, 0, 1)
	} satisfies Whole<Note>;
}

function readChord(r: Reader, raw: Raw, path: string): ChordSpan | null {
	if (!(typeof raw.beats === 'number' && raw.beats > 0)) return null;
	return {
		chord: r.text(raw.chord, `${path}.chord`, '', 40),
		beats: r.number(raw.beats, `${path}.beats`, 4, 0, FAR)
	} satisfies Whole<ChordSpan>;
}

function readSections(r: Reader, v: unknown, path: string): Section[] {
	const taken = new Set<string>();
	return r.list(
		v,
		path,
		(raw, at) =>
			({
				id: r.id(raw.id, `${at}.id`, taken),
				kind: r.oneOf(raw.kind, `${at}.kind`, SECTION_KINDS, 'verse'),
				bars: r.whole(raw.bars, `${at}.bars`, 4, 0, 1000),
				chords: r.list(raw.chords, `${at}.chords`, (c, p) => readChord(r, c, p)),
				lyrics: r.text(raw.lyrics, `${at}.lyrics`),
				melody: r.list(raw.melody, `${at}.melody`, (n, p) => readNote(r, n, p)),
				strength: r.maybe(raw.strength, `${at}.strength`, readStrength)
			}) satisfies Whole<Section>,
		PART
	);
}

function readMeter(r: Reader, v: unknown, path: string): Meter {
	const raw = isObject(v) ? v : {};
	return {
		beats: r.whole(raw.beats, `${path}.beats`, 4, 1, 32),
		unit: r.oneOf(raw.unit, `${path}.unit`, [4, 8] as const, 4)
	} satisfies Whole<Meter>;
}

// ------------------------------------------------------------------------------------ sound

/** null: left out. What it says can be read again from the sound's own file (projects.ts). */
function readAsset(r: Reader, raw: Raw, path: string, taken: Set<string>): Asset | null {
	const { id, channels, frames, scale } = raw;
	if (!isId(id) || taken.has(id) || raw.sampleRate !== WAV_RATE) return null;
	if (channels !== 1 && channels !== 2) return null;
	if (!(Number.isInteger(frames) && (frames as number) >= 0)) return null;
	if (!(typeof scale === 'number' && scale >= 1 && scale < Infinity)) return null;
	taken.add(id);
	return {
		id,
		sampleRate: WAV_RATE,
		channels,
		frames: frames as number,
		scale,
		bytes: r.number(raw.bytes, `${path}.bytes`, 0, 0, Number.MAX_SAFE_INTEGER)
	} satisfies Whole<Asset>;
}

function readFit(r: Reader, v: unknown, path: string): Fit {
	const raw = isObject(v) ? v : {};
	return {
		offset: r.number(raw.offset, `${path}.offset`, 0, -FAR, FAR),
		rate: r.number(raw.rate, `${path}.rate`, 1, 0.1, 10),
		confidence: r.number(raw.confidence, `${path}.confidence`, 0, 0, 1)
	} satisfies Whole<Fit>;
}

function readSelection(r: Reader, v: unknown, path: string): Selection {
	const defaults = defaultSelection();
	const read = validSelection(mergeSettings(defaults, v), defaults);
	if (canonicalJson(read) !== canonicalJson(v)) r.bad(path);
	return read;
}

function readRequest(r: Reader, v: unknown, path: string): GenerateRequest {
	// The defaults' style and lyrics are the old page's example song
	const defaults: GenerateRequest = { ...defaultRequest(), style: '', lyrics: '' };
	const read = { ...validRequest(mergeSettings(defaults, v), defaults) };
	if (isObject(v)) {
		// Absent means something else than the default would say
		if (!Object.hasOwn(v, 'fast')) delete read.fast;
		if (v.semanticTokens !== undefined)
			read.semanticTokens = r.codes(v.semanticTokens, `${path}.semanticTokens`, CODEC_SIZE);
	}
	if (canonicalJson(read) !== canonicalJson(v)) r.bad(path);
	return read;
}

function readOutcome(r: Reader, v: unknown, path: string): Outcome {
	// a song from before anybody listened to them has none
	if (v !== undefined && !isObject(v)) r.bad(path);
	const raw = isObject(v) ? v : {};
	const maybe = (key: keyof Outcome, min: number, max: number): number | null => {
		const value = raw[key];
		if (value === null || value === undefined) return null;
		if (typeof value === 'number') return r.number(value, `${path}.${key}`, 0, min, max);
		// what is no number is not known, which is something else than 0
		r.bad(`${path}.${key}`);
		return null;
	};
	return {
		share: maybe('share', 0, 1),
		heard: maybe('heard', 0, 1),
		slip: maybe('slip', -60, 60)
	} satisfies Whole<Outcome>;
}

function readOpening(r: Reader, raw: Raw, path: string): Opening | null {
	const until = r.number(raw.until, `${path}.until`, 0, 0, FAR);
	if (!until) return null;
	return {
		id: r.ref(raw.id, `${path}.id`) ?? newId(),
		until,
		fit: readFit(r, raw.fit, `${path}.fit`)
	} satisfies Whole<Opening>;
}

function readSong(r: Reader, raw: Raw, path: string, taken: Set<string>): Song | null {
	// Neither music nor a sound: nothing of it is left
	if (!Array.isArray(raw.tokens) && !isId(raw.assetId)) return null;
	const tokens = r.codes(raw.tokens, `${path}.tokens`, CODEC_SIZE);
	const abcIds = raw.abcIds === null ? null : r.codes(raw.abcIds, `${path}.abcIds`, VOCAB_SIZE);
	const whole = (given: unknown, read: number[]) =>
		Array.isArray(given) && given.length === read.length;
	// most songs have neither of these two
	const openings =
		raw.openings === undefined
			? []
			: r.list(raw.openings, `${path}.openings`, (o, at) => readOpening(r, o, at));
	const ledBy = raw.ledBy === undefined ? null : r.ref(raw.ledBy, `${path}.ledBy`);
	return {
		...(openings.length && { openings: openings.sort((a, b) => a.until - b.until) }),
		...(ledBy !== null && { ledBy }),
		id: r.id(raw.id, `${path}.id`, taken),
		createdAt: r.date(raw.createdAt, `${path}.createdAt`),
		kind: r.oneOf(raw.kind, `${path}.kind`, ['band', 'solo'] as const, 'band'),
		selection: readSelection(r, raw.selection, `${path}.selection`),
		request: readRequest(r, raw.request, `${path}.request`),
		// Part of a score's ids is another score: the text is encoded again instead
		abcIds: abcIds && whole(raw.abcIds, abcIds) ? abcIds : null,
		tokens,
		// Latents of other tokens than these are no use
		latents: r.flag(raw.latents, `${path}.latents`) && whole(raw.tokens, tokens),
		assetId: r.ref(raw.assetId, `${path}.assetId`) ?? newId(),
		fit: readFit(r, raw.fit, `${path}.fit`),
		sections: readSections(r, raw.sections, `${path}.sections`),
		parentId: r.ref(raw.parentId, `${path}.parentId`),
		outcome: readOutcome(r, raw.outcome, `${path}.outcome`)
	} satisfies Whole<Omit<Song, 'openings' | 'ledBy'>>;
}

// ------------------------------------------------------------------------------------ timeline

function readOrigin(r: Reader, v: unknown, path: string): TakeOrigin {
	const raw = isObject(v) ? v : {};
	const { type } = raw;
	if (type === 'split' && isId(raw.songId)) return { type, songId: raw.songId };
	if (type === 'solo' && isId(raw.songId))
		return { type, songId: raw.songId, ...(raw.cleaned === true && { cleaned: true }) };
	if (type === 'recording')
		return { type, latency: r.number(raw.latency, `${path}.latency`, 0, -10, 10) };
	if (type === 'midi') {
		const name = r.text(raw.name, `${path}.name`);
		return { type, name, instrument: r.text(raw.instrument, `${path}.instrument`) };
	}
	if (type !== 'import') r.bad(path);
	return { type: 'import', name: type === 'import' ? r.text(raw.name, `${path}.name`) : '' };
}

function readClip(r: Reader, raw: Raw, path: string, taken: Set<string>): Clip {
	const takeIds = new Set<string>();
	const takes = r.list(
		raw.takes,
		`${path}.takes`,
		(t, at) =>
			({
				id: r.id(t.id, `${at}.id`, takeIds),
				createdAt: r.date(t.createdAt, `${at}.createdAt`),
				origin: readOrigin(r, t.origin, `${at}.origin`),
				assetId: r.ref(t.assetId, `${at}.assetId`),
				from: r.number(t.from, `${at}.from`, 0, -FAR, FAR),
				fit: r.maybe(t.fit, `${at}.fit`, readFit),
				notes: r.list(t.notes, `${at}.notes`, (n, p) => readNote(r, n, p)),
				madeFor: t.madeFor === null ? null : r.text(t.madeFor, `${at}.madeFor`, '', 64),
				kept: r.flag(t.kept, `${at}.kept`)
			}) satisfies Whole<Take>,
		PART
	);
	let active = r.ref(raw.active, `${path}.active`);
	if (raw.active !== null && !takes.some((t) => t.id === active)) {
		// It played something: the newest take there is, not silence
		r.bad(`${path}.active`);
		active = takes.at(-1)?.id ?? null;
	}
	return {
		id: r.id(raw.id, `${path}.id`, taken),
		sectionId: r.ref(raw.sectionId, `${path}.sectionId`),
		start: r.number(raw.start, `${path}.start`, 0, -FAR, FAR),
		length: r.number(raw.length, `${path}.length`, 4, 0, FAR),
		takes,
		active,
		gain: r.number(raw.gain, `${path}.gain`, 0, -200, 60),
		fadeIn: r.number(raw.fadeIn, `${path}.fadeIn`, 0, 0, FAR),
		fadeOut: r.number(raw.fadeOut, `${path}.fadeOut`, 0, 0, FAR)
	} satisfies Whole<Clip>;
}

function readTrack(r: Reader, raw: Raw, path: string, taken: Set<string>): Track {
	const clipIds = new Set<string>();
	const on = (['voice', 'instrument'] as const).find((x) => x === raw.on);
	return {
		id: r.id(raw.id, `${path}.id`, taken),
		name: r.text(raw.name, `${path}.name`),
		kind: r.oneOf(raw.kind, `${path}.kind`, STEM_KINDS, 'other'),
		...(on && { on }),
		style: r.text(raw.style, `${path}.style`),
		clips: r.list(raw.clips, `${path}.clips`, (c, at) => readClip(r, c, at, clipIds), PART),
		level: r.number(raw.level, `${path}.level`, 0, -200, 60),
		pan: r.number(raw.pan, `${path}.pan`, 0, -1, 1),
		mute: r.flag(raw.mute, `${path}.mute`),
		solo: r.flag(raw.solo, `${path}.solo`)
	} satisfies Whole<Omit<Track, 'on'>>;
}

/**
 * The project in `value`, or null when there is nothing of one in it. `maxItems` bounds what is
 * read from a file somebody else may have made, in notes: a take counts for 10 of them, a song for
 * 50. Past it, TooManyItems is thrown.
 */
export function parseProject(value: unknown, maxItems = Infinity): ParsedProject | null {
	if (!isObject(value)) return null;
	if (![value.sections, value.tracks, value.songs].some(Array.isArray)) return null;
	const raw = migrate(value);
	const r = new Reader(maxItems);
	if (typeof value.version !== 'number') r.bad('version');
	const ids = () => new Set<string>();
	const [assetIds, songIds, trackIds] = [ids(), ids(), ids()];
	const createdAt = r.date(raw.createdAt, 'createdAt');
	const style = r.text(raw.style, 'style');
	const strongTags = readStrongTags(r, raw.strongTags, 'strongTags', style);
	const project = {
		...(strongTags.length && { strongTags }),
		version: PROJECT_VERSION,
		id: r.id(raw.id, 'id', ids()),
		name: r.text(raw.name, 'name', '', 1000),
		createdAt,
		modifiedAt: r.date(raw.modifiedAt, 'modifiedAt', createdAt),
		tempo: r.number(raw.tempo, 'tempo', 100, 10, 1000),
		meter: readMeter(r, raw.meter, 'meter'),
		key: r.text(raw.key, 'key', 'C', 40),
		style,
		strength: readStrength(r, raw.strength, 'strength'),
		sections: readSections(r, raw.sections, 'sections'),
		tracks: r.list(raw.tracks, 'tracks', (t, at) => readTrack(r, t, at, trackIds), PART),
		songs: r.list(raw.songs, 'songs', (s, at) => readSong(r, s, at, songIds), SONG),
		assets: r.list(raw.assets, 'assets', (a, at) => readAsset(r, a, at, assetIds)),
		masterLevel: r.number(raw.masterLevel, 'masterLevel', 0, -200, 60)
	} satisfies Whole<Omit<Project, 'strongTags'>>;
	return {
		project,
		problems: r.problems,
		newer: typeof value.version === 'number' && value.version > PROJECT_VERSION
	};
}
