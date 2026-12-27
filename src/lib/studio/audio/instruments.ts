// The built-in instruments: which there are, and notes to samples. Each note is computed once and
// kept for a while; playing is then only adding up. Used for chord previews, MIDI takes and lines,
// live and in a mixdown.

import type { PlannedNote } from './plan';
import { RATE, roomFor } from './sound';
import {
	bass,
	drum,
	electricPiano,
	frequencyOf,
	guitar,
	lead,
	pad,
	piano,
	strings,
	type Voice
} from './voices';

export const INSTRUMENT_IDS = [
	'piano',
	'electric-piano',
	'guitar',
	'bass',
	'pad',
	'strings',
	'lead',
	'drums'
] as const;
export type InstrumentId = (typeof INSTRUMENT_IDS)[number];

interface Instrument {
	channels: 1 | 2;
	/** Seconds to nothing after the note is let go. Drums aren't let go: how long a hit rings. */
	release: number;
	/** Seconds a note sounds at most, however long it is held. */
	rings: number;
	voice(frequency: number, velocity: number, pitch: number): Voice;
}

const INSTRUMENTS: Record<InstrumentId, Instrument> = {
	piano: { channels: 1, release: 0.45, rings: 14, voice: piano },
	'electric-piano': { channels: 2, release: 0.4, rings: 12, voice: electricPiano },
	guitar: { channels: 1, release: 0.35, rings: 8, voice: guitar },
	bass: { channels: 1, release: 0.18, rings: 10, voice: bass },
	pad: { channels: 2, release: 1.4, rings: 60, voice: pad },
	strings: { channels: 2, release: 0.6, rings: 60, voice: strings },
	lead: { channels: 1, release: 0.2, rings: 60, voice: lead },
	drums: { channels: 2, release: 2.4, rings: 2.4, voice: (_, v, pitch) => drum(pitch, v) }
};

/** An id from a project file or a newer version that isn't one of ours plays as a piano. */
export function instrumentId(id: string): InstrumentId {
	return INSTRUMENT_IDS.find((i) => i === id) ?? 'piano';
}

/** 1: the same on both sides. */
export function instrumentChannels(id: string): 1 | 2 {
	return INSTRUMENTS[instrumentId(id)].channels;
}

/** Frames a note can sound for after its end. */
export function instrumentTail(id: string): number {
	return Math.round(INSTRUMENTS[instrumentId(id)].release * RATE);
}

// ------------------------------------------------------------------------------------ tones

/** Tones are computed this many frames at a time, when they are first needed. */
const BLOCK = 12000;
/** Steps of how hard a note is struck that sound different; the level follows it exactly. */
const HARDNESS = 6;
/** Blocks of one channel kept: about 60 MB. */
const KEEP = 1300;

interface Block {
	channels: Float32Array[];
	/** `turn` when it was last needed. */
	used: number;
}

/** Counts calls of renderNotes. */
let turn = 0;
/** Blocks of one channel there are in all tones. */
let kept = 0;

/**
 * One held note. Its voice can only go on from where it is, so it stays there when old blocks are
 * forgotten: a chord held for a minute costs the same in its last second as in its first.
 */
class Tone {
	readonly blocks = new Map<number, Block>();
	private voice: Voice;
	/** How many blocks the voice has made. */
	private made = 0;

	constructor(
		private readonly of: Instrument,
		private readonly pitch: number,
		private readonly hardness: number
	) {
		this.voice = this.begin();
	}

	private begin(): Voice {
		return this.of.voice(frequencyOf(this.pitch), this.hardness, this.pitch);
	}

	block(i: number): Float32Array[] {
		const known = this.blocks.get(i);
		if (known) {
			known.used = turn;
			return known.channels;
		}
		if (i < this.made) {
			// back in a note whose start is forgotten
			this.voice = this.begin();
			this.made = 0;
		}
		for (;;) {
			const at = this.made++;
			const channels = Array.from({ length: this.of.channels }, () => new Float32Array(BLOCK));
			this.voice(channels);
			// those on the way there are kept while there is room
			if (!this.blocks.has(at) && (at === i || kept < KEEP)) {
				this.blocks.set(at, { channels, used: turn });
				kept += channels.length;
			}
			if (at === i) return channels;
		}
	}

	forget(i: number) {
		if (this.blocks.delete(i)) kept -= this.of.channels;
	}
}

/** By instrument, pitch and hardness. */
const tones = new Map<string, Tone>();

function toneOf(id: InstrumentId, pitch: number, velocity: number): Tone {
	const step = Math.max(1, Math.min(HARDNESS, Math.ceil(velocity * HARDNESS)));
	const key = `${id} ${pitch} ${step}`;
	const tone = tones.get(key) ?? new Tone(INSTRUMENTS[id], pitch, step / HARDNESS);
	tones.set(key, tone);
	return tone;
}

/** The blocks that weren't needed for longest go; a tone without any goes with them. */
function forgetOld() {
	if (kept <= KEEP) return;
	const old = [...tones.values()].flatMap((tone) =>
		[...tone.blocks].map(([i, { used }]) => ({ tone, i, used }))
	);
	old.sort((a, b) => a.used - b.used || a.i - b.i);
	for (const { tone, i } of old) {
		// some more than needed, not to sort them all again at the next note
		if (kept <= KEEP * 0.9) break;
		tone.forget(i);
	}
	for (const [key, tone] of tones) if (!tone.blocks.size) tones.delete(key);
}

/** How loud a velocity is: soft notes stay audible. */
export function velocityGain(velocity: number): number {
	const v = Math.max(0, Math.min(1, velocity));
	return 0.12 * v + 0.88 * v ** 1.7;
}

// ------------------------------------------------------------------------------------ notes

const CLOSED_HATS = [42, 44];
const OPEN_HAT = 46;
const CHOKE = Math.round(0.03 * RATE);

/** The notes heard in frames [from, to), given what each rings on for. */
export function notesIn<T extends PlannedNote>(
	notes: readonly T[],
	from: number,
	to: number,
	tail: number
): T[] {
	return notes.filter((n) => n.at < to && n.at + n.frames + tail > from);
}

/**
 * Frames [from, from + frames) of notes played on an instrument, one array a channel. A stretch
 * is the same whatever others are asked for before it.
 */
export function renderNotes(
	instrument: string,
	notes: readonly PlannedNote[],
	from: number,
	frames: number
): Float32Array<ArrayBuffer>[] {
	const id = instrumentId(instrument);
	const { channels, release, rings } = INSTRUMENTS[id];
	const room = roomFor(frames);
	const out = Array.from({ length: channels }, () => new Float32Array(room));
	const tail = Math.round(release * RATE);
	const longest = Math.round(rings * RATE);
	const heard = notesIn(notes, from, from + frames, tail);
	turn++;
	for (const n of heard) {
		const pitch = Math.max(0, Math.min(127, Math.round(n.pitch)));
		const gain = velocityGain(n.velocity);
		if (!gain) continue;
		let held = n.frames;
		let fade = tail;
		if (id === 'drums') {
			// a hit rings out, but a hi-hat that closes stops the open one
			held = longest - CHOKE;
			fade = CHOKE;
			if (pitch === OPEN_HAT)
				for (const h of heard)
					if (h.at > n.at && CLOSED_HATS.includes(h.pitch)) held = Math.min(held, h.at - n.at);
		} else if (held > longest - tail) held = longest - tail;
		addTone(out, toneOf(id, pitch, n.velocity), n.at - from, held, fade, gain);
	}
	forgetOld();
	return out;
}

/** Adds a tone that starts at sample `at` of `out`, held, then let go for `fade` samples. */
function addTone(
	out: Float32Array[],
	tone: Tone,
	at: number,
	held: number,
	fade: number,
	gain: number
) {
	const frames = out[0].length;
	const end = Math.min(frames, at + held + fade);
	for (let i = Math.max(0, at); i < end;) {
		const t = i - at;
		const b = Math.floor(t / BLOCK);
		const block = tone.block(b);
		const n = Math.min(end - i, BLOCK - (t - b * BLOCK));
		for (let c = 0; c < out.length; c++) {
			const from = block[c];
			const to = out[c];
			for (let k = 0, p = t - b * BLOCK; k < n; k++, p++) {
				const left = held + fade - (t + k);
				to[i + k] += from[p] * (left >= fade ? gain : gain * letGo(left / fade));
			}
		}
		i += n;
	}
}

/** 1 when it is let go to 0 at the end: falling fast first, and to nothing. */
function letGo(left: number): number {
	return left * Math.exp(-5 * (1 - left));
}
