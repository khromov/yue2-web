/**
 * The trailer's clock. Trailer time T runs from 0. The song is cut on the bar: its first chorus and
 * second verse, then its outro. The song's beats lie 55 ms after the score's, so with this start a bar
 * begins exactly on frame 3 + 48k and a beat on frame 3 + 12k.
 */
export const FPS = 30;
export const LENGTH = 34.4;
export const FRAMES = Math.round(LENGTH * FPS);

export const SONG_START = 28.755;
/** How far ahead of the second verse the outro is taken up: sixteen bars. */
export const SONG_JUMP = 25.6;
/** A part of the spectrum, up to `below` Hz (the last one: all that is left), and when it fades, in song time. */
export type Fade = { below?: number; width?: number; from: number; to: number };
/**
 * The join: low and high parts of the sound fade at times of their own, since what must not be heard differs.
 *
 * Out: the hiss of the second verse goes first, before it becomes the "F" of "Fuse"; the ring of its last drum and
 * guitar lasts until the voice comes in. In: "Byte" opens at 80.02, over the end of the last chorus. The voice
 * has nothing under 240 Hz, so the chorus's bass note is left out until it has died; its hiss, the end of
 * "costs", is gone 15 ms after the lips open.
 */
export const VERSE_OUT: Fade[] = [
	{ below: 2500, width: 900, from: 54.385, to: 54.432 },
	{ from: 54.26, to: 54.37 }
];
export const OUTRO_IN: Fade[] = [
	{ below: 240, width: 110, from: 80.09, to: 80.16 },
	{ below: 5000, width: 900, from: 80.02, to: 80.045 },
	{ from: 80.034, to: 80.055 }
];

export const BEAT = 0.4;
export const BAR = 1.6;
export const FIRST_BEAT = 0.1;

/** Trailer time of a bar, and of a beat in it. */
export const at = (bar: number, beat = 0) => FIRST_BEAT + bar * BAR + beat * BEAT;

/** Where each scene begins; the next one's start is its end. */
export const SCENES = {
	title: 0,
	/** C++ sinks, BLOOD comes up. */
	dead: at(2, 1),
	rose: at(3, 2),
	cloud: at(4, 2),
	race: at(7),
	organ: at(8, 3),
	/** The organ from the front: YOU ARE HEARING IT. */
	front: at(10, 2),
	heart: at(12),
	/** The heart beats: SONG OUT. */
	alive: at(14),
	strands: at(16),
	end: at(18)
};

/** What is rendered apart: the scenes, and the long last one in two. */
export const CUTS = [...Object.values(SCENES).slice(1), at(20)];

/** Song time to trailer time. */
export const fromSong = (s: number) =>
	s < SONG_START + SONG_JUMP + 0.1 ? s - SONG_START : s - SONG_START - SONG_JUMP;
