// What is wrong with a score or with a project's sections, as codes with places and numbers: the
// interface has the words, in its own language.

import { beatsPerBar } from '../model';
import { chordName, isChordName, nearestChord } from './chords';
import { isKeyName, parseKey } from './keys';
import {
	bandScore,
	readScore,
	unitAt,
	unitsPerBeat,
	VOICE_LINES,
	type SongForm,
	type VoiceId
} from './score';
import { placeChords, SAME, totalBeats } from './spans';

/** Each with the params it comes with. */
const LEVELS = {
	// The head
	/** `field`: M, L, Q or K has no line. */
	'field-missing': 'error',
	/** `field`, `value`: the line is there but can't be read. */
	'field-bad': 'error',
	/** `key`, `nearest`: not one of the thirty names; what it was taken for. */
	'key-unknown': 'error',
	/** `expected`: a line of the head, or one that names a voice, is not as the model writes it. */
	head: 'error',
	/** `name`, and `voice`, the one it was taken for: a misspelt one, or a third. */
	'voice-unknown': 'error',

	// Bars
	/** `has`, `wants`: units in the bar. A short one is filled with rest, a long one cut. */
	'bar-short': 'error',
	'bar-long': 'error',
	/** `vocal`, `ins`: bars of the two voices in a group. The shorter one is filled up. */
	'bar-count': 'error',
	/** `bars`, `most`: too many bars on a line. */
	'group-long': 'error',
	/** `field`: M or K changed in one voice and not in the other. */
	'voices-differ': 'error',
	/** `found`: a double bar, a repeat, an empty bar. */
	barline: 'error',
	/** No bar line at the end: the score may have been cut off there. */
	'line-end': 'error',
	/** `found`: this belongs on a line of its own. It was read as if it stood on one. */
	'line-joined': 'error',
	/** `most`: more bars than any song has. The rest was not read. */
	'too-long': 'error',

	// Notes and chords
	/** `length`: must be tied together from two. */
	length: 'error',
	/** `chord`, and `nearest` when it was taken for another; without it the chord was left out. */
	'chord-unknown': 'error',
	/** `chord`: chords belong to the voice Vocal. */
	'chord-in-ins': 'error',
	/** `chord`: a quote was not closed; the chord that was read from it. */
	'quote-open': 'error',
	/** A tie to another pitch, into a rest, or to nothing (`voice`). */
	'tie-pitch': 'error',
	'tie-rest': 'error',
	'tie-open': 'error',
	/** `pitch`: outside MIDI's 0 to 127. */
	pitch: 'error',
	/** `found`: nothing this ABC knows, or words among the music. It was skipped. */
	token: 'error',

	// The song
	/** `label`: not a part of a song we know; taken for a verse. */
	'section-unknown': 'warning',
	/** There is no bar in it. */
	'no-music': 'error',

	// A project's sections
	/** No section at all. */
	'no-sections': 'error',
	/** `tempo`: outside `low` to `high`, which the model's scores keep to. */
	tempo: 'warning',
	/** `bars`: not a whole number above 0. */
	'section-bars': 'error',
	/** `has`, `wants`: quarter notes of chords in a section. */
	'chords-short': 'warning',
	'chords-long': 'error',
	/** A tune's note begins outside its section: after the end it is lost, before the start cut. */
	'note-outside': 'warning',
	/** Two notes of a tune at once, or too close for the score's grid: only one can be written. */
	'notes-overlap': 'warning'
} as const satisfies Record<string, 'error' | 'warning'>;

export type ProblemCode = keyof typeof LEVELS;

export interface Problem {
	code: ProblemCode;
	/** Where in the text, both from 1; 0 for a problem of a project. */
	line: number;
	column: number;
	voice?: VoiceId;
	/** Bar of the song, from 0. */
	bar?: number;
	/** Section of the project, from 0, and the quarter note in it. */
	section?: number;
	beat?: number;
	params: Record<string, string | number>;
}

/** An error the model's own scores never have; a warning is worth a look. */
export function levelOf(p: Problem): 'error' | 'warning' {
	return LEVELS[p.code];
}

/** The slowest and the fastest of the tempos that are common in songs. */
export const TEMPO_RANGE = [40, 220] as const;

const HEAD: readonly (readonly [RegExp, string])[] = [
	[/^X:1$/, 'X:1'],
	[/^T:$/, 'T:'],
	[/^M:/, 'M:'],
	[/^L:1\/\d+$/, 'L:1/16'],
	[/^Q:1\/4=\d+$/, 'Q:1/4='],
	[/^V: Vocal clef=treble name="Vocal Melody" snm="Vocal"$/, VOICE_LINES.vocal],
	[/^V: Ins clef=treble name="Ins Melody" snm="Inst\."$/, VOICE_LINES.ins],
	[/^K:/, 'K:']
];

/**
 * What is wrong with a score, in the order of the text: all that was skipped, mended or guessed at
 * in reading it, and a head that is not as the model writes it. What makes no difference is passed
 * over: blank lines, spaces at the end of one, a voice named twice.
 */
export function checkScore(text: string): Problem[] {
	const { problems } = readScore(text);
	const lines = text.replace(/^\ufeff/, '').split(/\r?\n/);
	const missing = problems.some((p) => p.code === 'field-missing');
	const off = HEAD.findIndex(([pattern], i) => !pattern.test(lines[i] ?? ''));
	// Only the first: one line too many moves all the others
	if (off >= 0 && !missing)
		problems.push({ code: 'head', line: off + 1, column: 1, params: { expected: HEAD[off][1] } });
	return problems.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** What in a project's sections a score can't hold, or holds otherwise than it stands there. */
export function checkSections(song: SongForm): Problem[] {
	const out: Problem[] = [];
	const add = (
		code: ProblemCode,
		params: Problem['params'] = {},
		section?: number,
		beat?: number
	) =>
		out.push({
			code,
			line: 0,
			column: 0,
			...(section === undefined ? {} : { section }),
			...(beat === undefined ? {} : { beat }),
			params
		});

	if (!isKeyName(song.key))
		add('key-unknown', { key: song.key, nearest: parseKey(song.key)?.name ?? 'C' });
	const [low, high] = TEMPO_RANGE;
	if (!(song.tempo >= low && song.tempo <= high)) add('tempo', { tempo: song.tempo, low, high });
	if (!song.sections.length) add('no-sections');
	const perBeat = unitsPerBeat(bandScore(song));

	song.sections.forEach((s, i) => {
		if (!Number.isInteger(s.bars) || s.bars < 1) return add('section-bars', { bars: s.bars }, i);
		const wants = s.bars * beatsPerBar(song.meter);
		const has = totalBeats(s.chords);
		// No chords at all is a choice: the model finds them
		if (s.chords.length && has < wants - SAME) add('chords-short', { has, wants }, i, has);
		if (has > wants + SAME) add('chords-long', { has, wants }, i, wants);
		for (const { chord, start } of placeChords(s.chords)) {
			if (!chord || isChordName(chord)) continue;
			const near = nearestChord(chord);
			const nearest = near && { nearest: chordName(near.chord) };
			add('chord-unknown', { chord, ...nearest }, i, start);
		}
		const notes = [...s.melody].sort((a, b) => a.start - b.start);
		const unit = (beat: number) => unitAt(beat, perBeat, wants * perBeat);
		notes.forEach((n, j) => {
			// One that was over before the section began is not heard in it
			const last = notes.slice(0, j).findLast((l) => l.start >= 0 || l.start + l.length > SAME);
			if (n.start < -SAME || n.start > wants - SAME) add('note-outside', {}, i, n.start);
			else if (
				last &&
				(last.start + last.length > n.start + SAME || unit(last.start) === unit(n.start))
			)
				add('notes-overlap', {}, i, n.start);
		});
	});
	return out;
}
