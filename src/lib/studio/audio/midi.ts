// MIDI files, to notes in quarter notes and back. Reading keeps the file's bars: a beat of the
// file is a beat of the project, whatever the tempos are; `asPlayed` keeps its seconds instead.
// The parser and writer (midi-file, MIT) are loaded when first used.

import type { MidiEvent } from 'midi-file';
import type { Meter, Note } from '../model';
import type { InstrumentId } from './instruments';

export interface TempoChange {
	/** Quarter notes from the start. */
	beat: number;
	bpm: number;
}

export interface MidiTrack {
	/** As the file names it; '' if it doesn't. */
	name: string;
	/** The built-in instrument that comes closest to what the file asks for. */
	instrument: InstrumentId;
	notes: Note[];
}

export interface MidiFile {
	/** Its first; 120 when it says nothing. */
	tempo: number;
	/** All of them, the first at beat 0. */
	tempos: TempoChange[];
	/** null: not said, or not one the studio has. */
	meter: Meter | null;
	/** "C", "Am", "F#m", "Bb"; null: not said. Many files say C and mean nothing. */
	key: string | null;
	/** Those that have notes; one for each channel where a track mixes several. */
	tracks: MidiTrack[];
	/** Quarter notes to the end of the last note. */
	beats: number;
}

export interface MidiPart {
	name: string;
	notes: readonly Note[];
	instrument?: InstrumentId;
}

export interface MidiSong {
	tempo: number;
	meter: Meter;
	/** "C", "Am", "F#m", "Bb" */
	key?: string;
	name?: string;
	parts: readonly MidiPart[];
	/** Names on the timeline: the sections, or the chords. */
	markers?: readonly { beat: number; text: string }[];
}

/**
 * More than twenty a second for an hour, the longest a song may be (sound.ts). Files with more are made
 * to be looked at, not to be played: the page would stand still over them, and a project with some of
 * those in it is one that can't be opened again (store/file.ts).
 */
export const MOST_NOTES = 100_000;

export class TooManyNotesError extends Error {
	constructor() {
		super('The MIDI file has more notes than any song.');
		this.name = 'TooManyNotesError';
	}
}

const TICKS = 480;
const DRUMS = 9;
const SUSTAIN = 64;

type Library = Pick<typeof import('midi-file'), 'parseMidi' | 'writeMidi'>;

async function library(): Promise<Library> {
	// a CommonJS module: some bundlers put its names on the default export only
	const m: Partial<Library> & { default?: Library } = await import('midi-file');
	return m.parseMidi && m.writeMidi ? (m as Library) : m.default!;
}

// ------------------------------------------------------------------------------------ reading

export async function readMidi(file: ArrayBuffer | Uint8Array): Promise<MidiFile> {
	const { parseMidi } = await library();
	const bytes = midiChunks(file instanceof Uint8Array ? file : new Uint8Array(file));
	let data;
	try {
		data = parseMidi(new Bytes(bytes.buffer));
	} catch (e) {
		// it throws plain text
		const why = e instanceof Error ? e.message : String(e);
		throw new Error(`The MIDI file can't be read: ${why}`, { cause: e });
	}
	const { header } = data;
	// Files timed in film frames have no beats: they count 120 a minute, as if they said nothing
	const perBeat =
		header.ticksPerBeat || ((header.framesPerSecond || 25) * (header.ticksPerFrame || 40)) / 2;
	const tempos: TempoChange[] = [];
	const tracks: MidiTrack[] = [];
	let count = 0;
	let meter: Meter | null = null;
	let key: string | null = null;
	let offset = 0;
	for (const events of data.tracks) {
		let tick = offset;
		let name = '';
		const channels = new Map<number, ChannelNotes>();
		const channel = (i: number) => {
			const c = channels.get(i) ?? new ChannelNotes(i);
			channels.set(i, c);
			return c;
		};
		for (const e of events) {
			// a broken one can be anything, less than nothing too
			tick += e.deltaTime > 0 ? e.deltaTime : 0;
			const beat = tick / perBeat;
			if (e.type === 'trackName') name ||= text(e.text);
			else if (e.type === 'setTempo' && e.microsecondsPerBeat > 0 && header.ticksPerBeat)
				tempos.push({ beat, bpm: 60e6 / e.microsecondsPerBeat });
			else if (e.type === 'timeSignature') meter ??= meterOf(e.numerator, e.denominator);
			else if (e.type === 'keySignature') key ??= keyName(e.key, e.scale === 1);
			else if (e.type === 'programChange') channel(e.channel).choose(e.programNumber);
			else if (e.type === 'noteOn') {
				if (++count > MOST_NOTES) throw new TooManyNotesError();
				channel(e.channel).on(e.noteNumber, e.velocity, beat);
			} else if (e.type === 'noteOff') channel(e.channel).off(e.noteNumber, beat);
			else if (e.type === 'controller' && e.controllerType === SUSTAIN)
				channel(e.channel).sustain(e.value >= 64, beat);
		}
		for (const [, c] of [...channels].sort(([a], [b]) => a - b)) {
			const notes = c.end(tick / perBeat);
			if (notes.length) tracks.push({ name, instrument: c.instrument, notes });
		}
		// in format 2 the tracks are pieces that follow each other
		if (header.format === 2) offset = tick;
	}
	tempos.sort((a, b) => a.beat - b.beat);
	const tempo = tempos[0]?.bpm ?? 120;
	if (tempos[0]?.beat !== 0) tempos.unshift({ beat: 0, bpm: tempo });
	const beats = tracks.reduce(
		(end, t) => t.notes.reduce((e, n) => Math.max(e, n.start + n.length), end),
		0
	);
	return { tempo, tempos, meter, key, tracks, beats };
}

/**
 * What the parser reads from. It takes a length that is broken for one less than nothing, goes back by
 * it and reads the same bytes again, for ever: here that is an error. A part of it is one of these too.
 */
class Bytes extends Uint8Array<ArrayBuffer> {
	override slice(from = 0, to = this.length): Uint8Array<ArrayBuffer> {
		if (to < from) throw new Error('a length in it is broken.');
		return super.slice(from, to);
	}
}

/** The header and the tracks; other programs' own chunks are to be skipped, and a cut-off end. */
function midiChunks(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	const id = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
	// some files come in a RIFF wrapper
	const start = id(0) === 'RIFF' && id(8) === 'RMID' ? 20 : 0;
	if (id(start) !== 'MThd') throw new Error('Not a MIDI file.');
	const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const parts: Uint8Array[] = [];
	const wanted = 1 + (bytes.length >= start + 12 ? v.getUint16(start + 10) : 0);
	// what comes after the last track is not music, and often no chunk either
	for (let at = start; at + 8 <= bytes.length && parts.length < wanted;) {
		const end = at + 8 + v.getUint32(at + 4);
		if (end > bytes.length) throw new Error('The MIDI file is cut short.');
		if (at === start || id(at) === 'MTrk') parts.push(bytes.subarray(at, end));
		at = end;
	}
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/** Collects one channel's notes: which end belongs to which start, and what the pedal holds. */
class ChannelNotes {
	private program: number | null = null;
	private readonly notes: Note[] = [];
	private readonly down = new Map<number, Note[]>();
	private readonly held = new Map<number, Note>();
	private pedal = false;

	constructor(private readonly channel: number) {}

	get instrument(): InstrumentId {
		return this.channel === DRUMS ? 'drums' : instrumentOf(this.program ?? 0);
	}

	/** The sound its first note has: many files go to sound 0 first, then to the one they mean. */
	choose(program: number) {
		if (!this.notes.length) this.program = program;
		else this.program ??= program;
	}

	on(pitch: number, velocity: number, beat: number) {
		// cut off in the middle, or not what they should be
		if (!(pitch <= 127 && velocity <= 127)) return;
		this.letGo(pitch, beat);
		const note: Note = { start: beat, length: 0, pitch, velocity: velocity / 127 };
		this.notes.push(note);
		const same = this.down.get(pitch);
		if (same) same.push(note);
		else this.down.set(pitch, [note]);
	}

	off(pitch: number, beat: number) {
		// the first struck is the first let go
		const note = this.down.get(pitch)?.shift();
		if (!note) return;
		note.length = beat - note.start;
		if (this.pedal) this.held.set(pitch, note);
	}

	sustain(down: boolean, beat: number) {
		this.pedal = down;
		if (!down) for (const pitch of [...this.held.keys()]) this.letGo(pitch, beat);
	}

	private letGo(pitch: number, beat: number) {
		const note = this.held.get(pitch);
		if (note) note.length = beat - note.start;
		this.held.delete(pitch);
	}

	end(beat: number): Note[] {
		for (const pitch of [...this.held.keys()]) this.letGo(pitch, beat);
		for (const notes of this.down.values()) for (const n of notes) n.length = beat - n.start;
		// a hit has no length of its own: drum notes are often written with none
		for (const n of this.notes) n.length = Math.max(n.length, 1 / 32);
		return this.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
	}
}

/** Names are bytes in the file: UTF-8 in most of today's, Latin-1 in old ones. */
function text(raw: string): string {
	const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
	let s = raw;
	try {
		s = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		// Latin-1, which is what it was read as
	}
	return s.replaceAll('\0', '').trim();
}

function meterOf(beats: number, unit: number): Meter | null {
	if (!(beats >= 1 && beats <= 16)) return null;
	if (unit === 4 || unit === 8) return { beats, unit };
	return unit === 2 ? { beats: beats * 2, unit: 4 } : null;
}

const SHARPS = 'FCGDAEB';

/** Sharps (below 0: flats) and mode, to "C", "Am", "F#m", "Bb". */
function keyName(sharps: number, minor: boolean): string | null {
	if (!(Math.abs(sharps) <= 7)) return null;
	const at = sharps + (minor ? 3 : 0) + 1; // on the line of fifths, from F
	const alter = Math.floor(at / 7);
	return (
		SHARPS[((at % 7) + 7) % 7] +
		(alter < 0 ? 'b' : '#').repeat(Math.abs(alter)) +
		(minor ? 'm' : '')
	);
}

function keySignature(key: string): { key: number; scale: number } | null {
	const m = /^([A-G])(#|b)?(m)?$/.exec(key);
	if (!m) return null;
	const at = SHARPS.indexOf(m[1]) - 1 + (m[2] === '#' ? 7 : m[2] === 'b' ? -7 : 0);
	const sharps = at - (m[3] ? 3 : 0);
	return Math.abs(sharps) <= 7 ? { key: sharps, scale: m[3] ? 1 : 0 } : null;
}

/** General MIDI's 128 sounds, by the first number of each run, to ours. */
const PROGRAMS: [number, InstrumentId][] = [
	[0, 'piano'],
	[4, 'electric-piano'],
	[6, 'piano'],
	[8, 'electric-piano'], // bells and mallets
	[16, 'pad'], // organs
	[24, 'guitar'],
	[32, 'bass'],
	[40, 'strings'],
	[45, 'guitar'], // plucked strings, harp
	[47, 'piano'],
	[48, 'strings'],
	[52, 'pad'], // choirs
	[55, 'strings'],
	[56, 'lead'], // brass, reeds, pipes
	[88, 'pad'],
	[104, 'guitar'], // sitar, banjo, koto
	[108, 'electric-piano'],
	[110, 'lead'],
	[112, 'electric-piano']
];

function instrumentOf(program: number): InstrumentId {
	return PROGRAMS.findLast(([from]) => program >= from)![1];
}

const PROGRAM_OF: Record<InstrumentId, number> = {
	piano: 0,
	'electric-piano': 4,
	guitar: 25,
	bass: 33,
	pad: 89,
	strings: 48,
	lead: 81,
	drums: 0
};

/**
 * Notes at the seconds the file plays them at, on a project's beats: for something played without
 * a click, whose bars mean nothing.
 */
export function asPlayed(
	notes: readonly Note[],
	tempos: readonly TempoChange[],
	tempo: number
): Note[] {
	const at = (beat: number) => (secondsAt(tempos, beat) * tempo) / 60;
	return notes.map((n) => {
		const start = at(n.start);
		return { ...n, start, length: at(n.start + n.length) - start };
	});
}

/** Seconds from the start to a beat, through the tempo changes before it. */
export function secondsAt(tempos: readonly TempoChange[], beat: number): number {
	let seconds = 0;
	for (let i = 0; i < tempos.length; i++) {
		const from = i === 0 ? 0 : tempos[i].beat;
		const to = Math.min(beat, tempos[i + 1]?.beat ?? Infinity);
		if (to > from) seconds += ((to - from) * 60) / tempos[i].bpm;
	}
	return seconds;
}

// ------------------------------------------------------------------------------------ writing

/** A file with a track of its own for each part (and a first one for tempo, meter, key, markers). */
export async function writeMidiFile(song: MidiSong): Promise<Uint8Array<ArrayBuffer>> {
	const { writeMidi } = await library();
	const ticks = (beat: number) => Math.max(0, Math.round(beat * TICKS));
	const { meter } = song;
	const head: Timed[] = [
		{
			tick: 0,
			event: { deltaTime: 0, type: 'setTempo', microsecondsPerBeat: Math.round(60e6 / song.tempo) }
		},
		{
			tick: 0,
			event: {
				deltaTime: 0,
				type: 'timeSignature',
				numerator: meter.beats,
				denominator: meter.unit,
				metronome: 96 / meter.unit,
				thirtyseconds: 8
			}
		}
	];
	if (song.name)
		head.unshift({ tick: 0, event: { deltaTime: 0, type: 'trackName', text: raw(song.name) } });
	const signature = song.key ? keySignature(song.key) : null;
	if (signature)
		head.push({ tick: 0, event: { deltaTime: 0, type: 'keySignature', ...signature } });
	for (const m of song.markers ?? [])
		head.push({ tick: ticks(m.beat), event: { deltaTime: 0, type: 'marker', text: raw(m.text) } });

	let next = 0;
	const tracks = song.parts.map((part) => {
		const instrument = part.instrument ?? 'piano';
		// sixteen channels: more parts than that share them, which only matters to old synths
		const channel =
			instrument === 'drums' ? DRUMS : next % 15 < DRUMS ? next % 15 : (next % 15) + 1;
		if (instrument !== 'drums') next++;
		const events: Timed[] = [
			{ tick: 0, event: { deltaTime: 0, type: 'trackName', text: raw(part.name) } },
			{
				tick: 0,
				event: {
					deltaTime: 0,
					type: 'programChange',
					channel,
					programNumber: PROGRAM_OF[instrument]
				}
			}
		];
		for (const n of separate(part.notes)) {
			const noteNumber = Math.max(0, Math.min(127, Math.round(n.pitch)));
			// 0 would mean the note's end
			const velocity = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
			const on = ticks(n.start);
			const off = Math.max(on + 1, ticks(n.start + n.length));
			events.push({
				tick: on,
				event: { deltaTime: 0, type: 'noteOn', channel, noteNumber, velocity }
			});
			events.push({
				tick: off,
				event: { deltaTime: 0, type: 'noteOff', channel, noteNumber, velocity: 0 }
			});
		}
		return inOrder(events);
	});
	return Uint8Array.from(
		writeMidi({
			header: { format: 1, numTracks: tracks.length + 1, ticksPerBeat: TICKS },
			tracks: [inOrder(head), ...tracks]
		})
	);
}

interface Timed {
	tick: number;
	event: MidiEvent;
}

/** Times from event to event; at one time ends come before starts, so that a note can repeat. */
function inOrder(events: Timed[]): MidiEvent[] {
	const rank = (e: MidiEvent) => (e.type === 'noteOff' ? 1 : e.type === 'noteOn' ? 2 : 0);
	events.sort((a, b) => a.tick - b.tick || rank(a.event) - rank(b.event));
	let at = 0;
	const out = events.map(({ tick, event }) => {
		event.deltaTime = tick - at;
		at = tick;
		return event;
	});
	return [...out, { deltaTime: 0, type: 'endOfTrack' }];
}

/** A pitch struck while it still sounds ends the one before: a file can't tell the two apart. */
function separate(notes: readonly Note[]): Note[] {
	const last = new Map<number, Note>();
	const sorted = notes
		.filter((n) => n.length > 0 && n.start + n.length > 0)
		.map((n) => ({ ...n }))
		.sort((a, b) => a.start - b.start);
	for (const n of sorted) {
		const before = last.get(n.pitch);
		if (before && before.start + before.length > n.start) before.length = n.start - before.start;
		last.set(n.pitch, n);
	}
	return sorted.filter((n) => n.length > 0);
}

/** UTF-8 as the writer wants it: a character a byte. */
function raw(s: string): string {
	return String.fromCharCode(...new TextEncoder().encode(s));
}
