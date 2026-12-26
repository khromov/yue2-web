// The studio's project: what a song in the editor is made of. Plain data only (it is stored in
// IndexedDB, written into project files and copied for undo): no classes, no functions in it.
// How the parts work together: docs/STUDIO.md.

import type { Selection } from '../yue2/pipeline';
import type { GenerateRequest } from '../yue2/request';

export const PROJECT_VERSION = 1;

// ------------------------------------------------------------------------------------ song form

export const SECTION_KINDS = [
	'intro',
	'verse',
	'pre-chorus',
	'chorus',
	'post-chorus',
	'bridge',
	'lead',
	'interlude',
	'outro'
] as const;
/** A `lead` is an instrument's solo; the model gets it as an instrumental part. */
export type SectionKind = (typeof SECTION_KINDS)[number];

/** A chord as the model reads it ("Am", "F#m7", "C/E"; theory/chords.ts), and how long it holds. */
export interface ChordSpan {
	/** '' is no chord. */
	chord: string;
	/** Quarter notes. A section's spans add up to its bars. */
	beats: number;
}

export interface Note {
	/** Quarter notes from the start of what holds the note (a section, a MIDI take). */
	start: number;
	length: number;
	/** MIDI note number, 60 = middle C. */
	pitch: number;
	/** 0..1 */
	velocity: number;
}

/** How hard the style and the lyrics pull: the request's cfgScale and cfgLyrics. */
export interface Strength {
	style: number;
	lyrics: number;
}

/** A tag of the style line that shall be heard more than the others (make/strong-tags.ts). */
export interface TagStrength {
	/** In small letters: the tag of the line that reads so, in whatever capitals. */
	tag: string;
	/** Of MusicJob.emphasis. The studio sets 2; 1 is from songs saved while there were two steps. */
	weight: 1 | 2;
}

export interface Section {
	id: string;
	kind: SectionKind;
	bars: number;
	chords: ChordSpan[];
	/** The words sung in it, without a [tag]. Empty: nothing is sung. */
	lyrics: string;
	/**
	 * The tune, if the person wrote or recorded one. Empty: a sung section gets a guide tune from its
	 * chords and syllables when it is made (theory/tune.ts), because the model left 10 of 17 takes
	 * unsung without one and none of 10 with one.
	 */
	melody: Note[];
	/** null: the song's. */
	strength: Strength | null;
}

export interface Meter {
	/** Beats a bar and the note that is one: 4/4, 3/4, 6/8. */
	beats: number;
	unit: 4 | 8;
}

// ------------------------------------------------------------------------------------ sound

/**
 * A sound file of the project (store/assets.ts holds the samples). Never changed once written: an
 * edit writes another.
 */
export interface Asset {
	id: string;
	/** 48000 always: what comes in at another rate is resampled. */
	sampleRate: 48000;
	channels: 1 | 2;
	/** Samples a channel. */
	frames: number;
	/**
	 * What the stored samples were divided by to stay within 1: multiply by it to have the sound
	 * as it was made. 1 for nearly everything.
	 */
	scale: number;
	/** Bytes in storage, for the storage meter. */
	bytes: number;
}

/**
 * Where a sound's beats are, against the project's grid. The model sets off up to 0.15 s late and
 * drifts by up to about 2 %. Beat b of what a sound plays is heard at
 * `offset + b * secondsPerBeat(tempo) * rate` seconds into it.
 */
export interface Fit {
	/** Seconds into the sound where beat 0 of what it plays lies. */
	offset: number;
	/** How many times faster it must play to keep the project's tempo; 1: as it is, 1.01: 1 % slow. */
	rate: number;
	/** 0..1: how sure the measurement is. Low ones are shown as such and can be set by hand. */
	confidence: number;
}

/** How a song came out, as far as anybody listened to it when it was made; null: nobody did. */
export interface Outcome {
	/** Of an instrument alone: 0..1 of its energy that the splitter takes for that instrument. */
	share: number | null;
	/** And how much of the line it was given is heard, 0..1. */
	heard: number | null;
	/** Of sections made again in their song: seconds late by their end, or early below 0. */
	slip: number | null;
}

/**
 * The start of a song that was made again. Nothing led into it, so it set off when it liked, at a
 * tempo of its own: up to the end of what goes on from it, the song's beats are where this says.
 */
export interface Opening {
	/** One and the same in every song that has it, as those made from this one do. */
	id: string;
	/** Quarter notes from the song's start to where the next opening's beat holds, or `Song.fit`. */
	until: number;
	fit: Fit;
}

/** Music the model made, with all it takes to go on from it. */
export interface Song {
	id: string;
	createdAt: number;
	/** The whole band, or one instrument alone. */
	kind: 'band' | 'solo';
	selection: Selection;
	/** As run, seeds resolved. */
	request: GenerateRequest;
	abcIds: number[] | null;
	/** 25 a second. */
	tokens: number[];
	/** Whether store/assets.ts holds its latents under the song's id. */
	latents: boolean;
	/** The sound as made. */
	assetId: string;
	/** Of all of it, or of what comes after its openings. make/songs.ts, fitAt(), has it for a beat. */
	fit: Fit;
	/** In order; absent, as in most songs and in all from before this was kept: none. */
	openings?: Opening[];
	/** The opening whose beat `fit` is, where the song went on from it to its end. */
	ledBy?: string;
	/**
	 * The sections it was made for, as they were, in order: which stretch of it plays which, and
	 * whether one has changed since.
	 */
	sections: Section[];
	/** The song it is a redone version of. */
	parentId: string | null;
	/** make/solo.ts and make/run.ts measure it. */
	outcome: Outcome;
}

// ------------------------------------------------------------------------------------ timeline

export const STEM_KINDS = [
	'vocals',
	'drums',
	'bass',
	'guitar',
	'piano',
	'keys',
	'strings',
	'lead',
	'other',
	'recording'
] as const;
export type StemKind = (typeof STEM_KINDS)[number];

export type TakeOrigin =
	/** Split from a song of the whole band. */
	| { type: 'split'; songId: string }
	/**
	 * The model playing one instrument alone. `cleaned`: the sound is what the splitter left of it, so
	 * that model's licence goes for it as well. Takes from before this was kept don't say.
	 */
	| { type: 'solo'; songId: string; cleaned?: true }
	| { type: 'recording'; latency: number }
	| { type: 'import'; name: string }
	/** Notes, played by an instrument of the app (audio/instruments.ts). */
	| { type: 'midi'; name: string; instrument: string };

/** One version of a clip. */
export interface Take {
	id: string;
	createdAt: number;
	origin: TakeOrigin;
	/** The sound; null for a MIDI take, which has notes. */
	assetId: string | null;
	/** Seconds into the sound (as fitted: `fit` undone) where the clip's start lies. */
	from: number;
	/** null: played as it is (recordings, imports the person placed). */
	fit: Fit | null;
	/** MIDI takes, and the notes heard in a recording once the person asked for them. */
	notes: Note[];
	/** What the section was when it was made (hashSection): another one now is out of date. */
	madeFor: string | null;
	kept: boolean;
}

export interface Clip {
	id: string;
	/** The section it belongs to and moves with; null: it stands where it was put. */
	sectionId: string | null;
	/** Quarter notes from the section's start, or from the song's when it has no section. */
	start: number;
	length: number;
	takes: Take[];
	/** Id of the take that plays; null: silence. */
	active: string | null;
	/** dB */
	gain: number;
	/** Seconds. */
	fadeIn: number;
	fadeOut: number;
}

/** What a recording is of. Nobody but the person knows: a hum and a guitar are both recorded. */
export type OnIt = 'voice' | 'instrument';

export interface Track {
	id: string;
	name: string;
	kind: StemKind;
	/** On a track of recordings, once the person has said it. */
	on?: OnIt;
	/** The words for the model when this stem is made alone ("solo upright bass"). */
	style: string;
	clips: Clip[];
	/** dB; -60 and below is silence. */
	level: number;
	/** -1 left .. 1 right */
	pan: number;
	mute: boolean;
	solo: boolean;
}

export interface Project {
	version: typeof PROJECT_VERSION;
	id: string;
	name: string;
	createdAt: number;
	modifiedAt: number;
	/** Whole quarter notes a minute, as the model writes them. */
	tempo: number;
	meter: Meter;
	/** As the score has it: "C", "Am", "F#m", "Bb" (theory/keys.ts). */
	key: string;
	/** The style line, in English, comma separated. */
	style: string;
	/** Those of its tags that shall be heard more, three at most; absent, as in most songs: none. */
	strongTags?: TagStrength[];
	strength: Strength;
	sections: Section[];
	tracks: Track[];
	/** Everything the model made for it, for going on from; the newest last. */
	songs: Song[];
	assets: Asset[];
	/** dB */
	masterLevel: number;
}

// ------------------------------------------------------------------------------------ helpers

/** Quarter notes in a bar. */
export function beatsPerBar(m: Meter): number {
	return (m.beats * 4) / m.unit;
}

export function secondsPerBeat(tempo: number): number {
	return 60 / tempo;
}

export function sectionBeats(s: Section, m: Meter): number {
	return s.bars * beatsPerBar(m);
}

/** Where each section starts, in quarter notes, and where the last one ends. */
export function sectionStarts(p: Pick<Project, 'sections' | 'meter'>): number[] {
	const starts = [0];
	for (const s of p.sections) starts.push(starts[starts.length - 1] + sectionBeats(s, p.meter));
	return starts;
}

/** The clip's start in quarter notes from the song's; null when its section is gone. */
export function clipStart(p: Pick<Project, 'sections' | 'meter'>, c: Clip): number | null {
	if (c.sectionId === null) return c.start;
	const i = p.sections.findIndex((s) => s.id === c.sectionId);
	return i < 0 ? null : sectionStarts(p)[i] + c.start;
}

const isTempo = (tag: string) => /^\d+(\.\d+)?\s*bpm$/i.test(tag);
const isInstrumental = (tag: string) => /^instrumental$/i.test(tag);

/** A style line's tags, without those that styleLine() (make/request.ts) puts in by itself. */
export function styleTags(style: string): string[] {
	return style
		.split(/[,\n]/)
		.map((tag) => tag.trim())
		.filter((tag) => tag && !isTempo(tag) && !isInstrumental(tag));
}

/** What tells two styles apart: another order of the tags, or one said twice, does nothing (docs/STUDIO.md). */
export const styleKey = (style: string): string =>
	[...new Set(styleTags(style).map((tag) => tag.toLowerCase()))].sort().join();

/** What of a song its sections' music depends on. */
type Form = Pick<Project, 'tempo' | 'meter' | 'key' | 'style'>;

/**
 * What of a section and its song the music depends on, as one short text: takes keep it to tell
 * whether they are out of date (isMadeFor). The id and the strength, a tag's too, are left out
 * (another strength is another take, not a wrong one).
 */
export function hashSection(p: Form, s: Section, style = styleKey(p.style)): string {
	const text = JSON.stringify([
		p.tempo,
		p.meter.beats,
		p.meter.unit,
		p.key,
		style,
		s.kind,
		s.bars,
		s.chords.map((c) => [c.chord, c.beats]),
		s.lyrics.trim(),
		s.melody.map((n) => [n.start, n.length, n.pitch])
	]);
	// FNV-1a, 64 bits in two halves: short, and the same in every browser
	let a = 0x811c9dc5;
	let b = 0x1000193;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 0x01000193);
		b = Math.imul(b ^ c, 0x85ebca6b);
	}
	return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Whether a take was made for a section as it is now. The first takes have the style as it was written. */
export const isMadeFor = (p: Form, s: Section, madeFor: string | null): boolean =>
	madeFor === hashSection(p, s) || madeFor === hashSection(p, s, p.style.trim());

export function newId(): string {
	// a page over plain http from another device has no randomUUID
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
	return [8, 12, 16, 20, 32].map((end, i) => hex.slice([0, 8, 12, 16, 20][i], end)).join('-');
}
