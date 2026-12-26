// A sung or played take as notes: which stretch of its sound to listen to, and what was heard on
// the song's grid. The listening itself is analysis/notes.ts.

import type { HeardNote } from '../analysis/notes';
import { quantise } from '../analysis/quantise';
import { chordRow } from '../make/request';
import { clipStart, secondsPerBeat, type Clip, type Note, type Project, type Take } from '../model';

/** Seconds heard on both sides of a clip: a note is told by how it begins and ends. */
const AROUND = 0.5;
/** Up to this tempo sixteenths are sung; above it they are more likely an eighth that came late. */
const SIXTEENTHS_TO = 112;

/** Seconds [from, to) of the take's sound as stored that its clip plays, and a little around. */
export function stretchOf(p: Project, clip: Clip, take: Take): { from: number; to: number } {
	const { offset, rate } = take.fit ?? { offset: 0, rate: 1 };
	const start = offset + take.from * rate;
	return {
		from: Math.max(0, start - AROUND),
		to: start + clip.length * secondsPerBeat(p.tempo) * rate + AROUND
	};
}

/**
 * Notes heard in a stretch that begins `from` seconds into the stored sound, on the song's grid and
 * in its key. In quarter notes from the start of the (fitted) sound, as Take.notes counts.
 */
export function onTheGrid(
	p: Project,
	clip: Clip,
	take: Take,
	heard: readonly HeardNote[],
	from: number
): Note[] {
	const { offset, rate } = take.fit ?? { offset: 0, rate: 1 };
	const beat = secondsPerBeat(p.tempo);
	const fitted = (seconds: number) => (from + seconds - offset) / rate;
	const at = clipStart(p, clip) ?? 0;
	const notes = quantise(
		heard.map((n) => ({ ...n, start: fitted(n.start), end: fitted(n.end) })),
		{
			tempo: p.tempo,
			// where the song's own first beat would be in this sound
			start: take.from - at * beat,
			sixteenths: p.tempo <= SIXTEENTHS_TO,
			key: p.key,
			chords: chordRow(p.sections, p.meter)
		}
	);
	const shift = take.from / beat - at;
	return notes
		.filter((n) => n.start >= at - 1e-3 && n.start < at + clip.length - 1e-3)
		.map((n) => ({ ...n, start: n.start + shift }));
}
