// Where a voice plugs in. A voice reads a line of text out and says where its sounds lie; how long
// each is to be in the song and how high is the plan's business (plan.ts), and it knows no voice.
//
// A new one: a Speaker in a file of its own, its files and languages in catalog.ts, and a line in
// speakers.ts that loads it. Nothing else has to know of it.

/** The two every voice has; which one speaks follows the style line (theory/tune.ts, voiceOf). */
export type Sex = 'woman' | 'man';

/** A sound that a line's letters stand for, on its way to a network. */
export interface ReadSound {
	/** As the network calls it; a mark (, . ? ! ; : — …), or SPACE between two words. */
	sign: string;
	stress: 0 | 1 | 2;
	vowel: boolean;
	/** Where its word is written in the text; -1 for a mark and a space. */
	at: number;
}

/** Between two words that no mark parts. */
export const SPACE = ' ';

/** One sound (or one letter, where a network tells no better) of a line as it was read out. */
export interface SpokenSound {
	/** Seconds from the start of what was spoken. The first begins at 0, each where the last ended. */
	from: number;
	to: number;
	/** What can be held, and is laid on a note. */
	vowel: boolean;
	/** 0: none, 1: the word's own, 2: a lesser one. */
	stress: 0 | 1 | 2;
	/** Where in the text the word it belongs to is written; -1: a silence, or a mark. */
	at: number;
}

export interface Spoken {
	sounds: readonly SpokenSound[];
	/** The voice's own pitch (MIDI, NaN where it has none), one value every `hop` seconds. */
	pitch: Float32Array;
	hop: number;
	/** What was spoken. null for a voice that has shape(): it is spoken again anyway. */
	audio: Float32Array | null;
}

export interface Speaker {
	/** Of the sounds it gives. */
	readonly rate: number;
	/**
	 * Reads a line as a person would. What isn't to be read is blank in `text`, so that every word is
	 * where it is in the lyrics. null: there is nothing in it to say. Numbers are the voice's to spell
	 * out; all the words it makes of one have that one's `at`.
	 */
	speak(text: string, sex: Sex): Promise<Spoken | null>;
	/**
	 * For a voice that can be told: the same line again, each of its sounds as many hops long as
	 * `hops` says, at the pitch in `pitch` (MIDI, one value a hop). Without it, what speak() gave is
	 * stretched and moved instead (stretch.ts), which costs a few words' clearness.
	 */
	shape?(
		text: string,
		sex: Sex,
		hops: readonly number[],
		pitch: Float32Array
	): Promise<Float32Array>;
}

/** A word that is sung: where it is written, and its syllables. */
export interface LineWord {
	from: number;
	to: number;
	syllables: number;
}

/** A note of the tune, in seconds from the line's start. */
export interface LineNote {
	at: number;
	long: number;
	midi: number;
}

/** read: words on the beat, each syllable at the nearest tone of the chord; sing: on the tune. */
export type Way = 'read' | 'sing';

/** A line and the place it has in the song: all its sound depends on, so equal ones are one sound. */
export interface VoiceLine {
	lang: string;
	sex: Sex;
	text: string;
	words: readonly LineWord[];
	way: Way;
	/** None: it is read at its own pace from the line's start. */
	notes: readonly LineNote[];
	/** The chords under it, as pitch classes; for `read` only. */
	chords: readonly { at: number; classes: readonly number[] }[];
	/** Semitones from the tune as written to where this voice sings it; for `sing` only. */
	octave: number;
	/** Seconds from the line's start until the next one's. */
	room: number;
}

/** A line made. */
export interface LineSound {
	/** 48 kHz, as numbers of 16 bits: a song's worth of them is kept in memory. */
	audio: Int16Array<ArrayBuffer>;
	/** Seconds from the line's start to the first sample: what comes before the first vowel is early. */
	at: number;
	/** Where each word begins, in seconds of `audio`. */
	words: number[];
}
