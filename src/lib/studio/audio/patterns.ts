// Ways to play a chord, as notes: for hearing chords before anything is made of them, and for
// chords as MIDI.

import { beatsPerBar, type Meter, type Note } from '../model';

export const PATTERNS = ['block', 'arpeggio', 'strum', 'bass-chord'] as const;
/**
 * block: held; arpeggio: one note after the other, up and down; strum: a guitar's strokes;
 * bass-chord: the bass on the strong beats, the chord between them.
 */
export type Pattern = (typeof PATTERNS)[number];

export interface VoicedChord {
	/** MIDI note numbers (theory/ voices them); empty: no chord. */
	pitches: readonly number[];
	/** Quarter notes. */
	beats: number;
	/** What the bass plays in bass-chord: the lowest pitch's note when absent. */
	bass?: number;
}

/** Seconds between two strings of a strum. */
const STRING = 0.016;

/** Beats from the bar's start of the strokes, in eighths, and whether the hand goes up. */
const STROKES_IN_FOUR: [number, boolean][] = [
	[0, false],
	[2, false],
	[3, true],
	[5, true],
	[6, false],
	[7, true]
];

/**
 * The notes of a progression, one chord after the other from beat 0. Patterns follow the bars,
 * which are counted from there too.
 */
export function patternNotes(
	chords: readonly VoicedChord[],
	pattern: Pattern,
	meter: Meter,
	tempo: number
): Note[] {
	const out: Note[] = [];
	let at = 0;
	for (const c of chords) {
		const pitches = [...new Set(c.pitches)].sort((a, b) => a - b);
		if (pitches.length && c.beats > 0) PLAY[pattern]({ ...c, pitches, at, meter, tempo }, out);
		at += c.beats;
	}
	return out.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

interface Span extends VoicedChord {
	pitches: number[];
	at: number;
	meter: Meter;
	tempo: number;
}

const PLAY: Record<Pattern, (s: Span, out: Note[]) => void> = {
	block(s, out) {
		// struck again at every bar line it is held over
		for (const { from, to } of bars(s))
			for (const pitch of s.pitches)
				out.push({ start: from, length: (to - from) * 0.97, pitch, velocity: 0.68 });
	},
	arpeggio(s, out) {
		const { pitches, at, beats } = s;
		const wave = [...pitches, ...pitches.slice(1, -1).reverse()];
		const step = 0.5;
		for (let i = 0; i * step < beats - 1e-6; i++) {
			const start = at + i * step;
			out.push({
				start,
				// it rings until the same string is needed again, or the chord is over
				length: Math.min(wave.length * step, at + beats - start) * 0.97,
				pitch: wave[i % wave.length],
				velocity: i % wave.length === 0 ? 0.74 : 0.6
			});
		}
	},
	strum(s, out) {
		const strokes = strokesOf(s);
		const string = (STRING * s.tempo) / 60;
		strokes.forEach(({ start, up }, i) => {
			const end = strokes[i + 1]?.start ?? s.at + s.beats;
			// the way up is lighter and catches the high strings only
			const hit = up ? s.pitches.slice(-3).reverse() : s.pitches;
			hit.forEach((pitch, k) => {
				const from = start + Math.min(k * string, (end - start) / 2);
				out.push({
					start: from,
					length: end - from,
					pitch,
					velocity: (up ? 0.48 : 0.68) - 0.02 * k
				});
			});
		});
	},
	'bass-chord'(s, out) {
		const low = s.bass ?? s.pitches[0];
		// into the bass's own octave: E1 to D#2
		const bass = 28 + ((((low - 28) % 12) + 12) % 12);
		const beat = 4 / s.meter.unit;
		// 6/8 goes in two threes, 4/4 in two twos, 3/4 in one three
		const group = s.meter.beats % 3 === 0 ? 3 : 2;
		for (const { from, to } of bars(s)) {
			for (let i = 0; from + i * beat < to - 1e-6; i++) {
				const start = from + i * beat;
				const strong = i % group === 0;
				const length = Math.min(strong ? beat * 1.6 : beat * 0.8, to - start);
				if (strong) out.push({ start, length, pitch: bass, velocity: 0.78 });
				else for (const pitch of s.pitches) out.push({ start, length, pitch, velocity: 0.56 });
			}
			// a chord too short for its second beat is still a chord
			if (to - from <= beat + 1e-6)
				for (const pitch of s.pitches)
					out.push({ start: from, length: to - from, pitch, velocity: 0.56 });
		}
	}
};

/** The chord's stretches between bar lines. */
function bars({ at, beats, meter }: Span): { from: number; to: number; bar: number }[] {
	const size = beatsPerBar(meter);
	const out = [];
	for (let bar = Math.floor(at / size + 1e-6) * size; bar < at + beats - 1e-6; bar += size)
		out.push({ from: Math.max(at, bar), to: Math.min(at + beats, bar + size), bar });
	return out;
}

function strokesOf(s: Span): { start: number; up: boolean }[] {
	const out: { start: number; up: boolean }[] = [];
	const four = s.meter.beats === 4 && s.meter.unit === 4;
	for (const { from, to, bar } of bars(s)) {
		const strokes: [number, boolean][] = four
			? STROKES_IN_FOUR
			: Array.from({ length: Math.round(beatsPerBar(s.meter) * 2) }, (_, i) => [
					i,
					s.meter.unit === 8 ? i % 3 !== 0 : i % 2 === 1
				]);
		const own = strokes
			.map(([eighth, up]) => ({ start: bar + eighth / 2, up }))
			.filter((k) => k.start >= from - 1e-6 && k.start < to - 1e-6);
		// a chord that comes in between two strokes is struck when it comes
		if (own[0]?.start !== from) own.unshift({ start: from, up: false });
		out.push(...own);
	}
	return out;
}
