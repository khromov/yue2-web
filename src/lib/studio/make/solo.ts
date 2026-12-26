// One instrument or one voice alone, for a section or a few: a short song of its own whose score has
// nothing but its line. The style line by itself is not enough (docs/STUDIO.md): what makes the
// model play one instrument is the written line, and for drums and voices a score that names no
// chords. Even so not every take is clean, so there are several, each with how well it came out.
//
// Measured on the 4.6B, a take counted as clean from 0.8 of its energy on (HTDemucs, 4 bars):
//   drums    3 of 10 as the band is asked for, 4 of 10 with the pull below, 6 of 8 with 8 bars
//            of run-up as well
//   voice    1 of 4 as the band is asked for, 2 of 4 with that pull, 4 of 6 with a tune written
//   bass     4 of 4 with either

import { CancelledError } from '../../yue2/cancelled';
import type { Selection } from '../../yue2/pipeline';
import { placeOctave, writtenRange } from '../analysis/quantise';
import {
	beatsPerBar,
	secondsPerBeat,
	sectionStarts,
	type Note,
	type Outcome,
	type Project,
	type Song,
	type StemKind
} from '../model';
import { keyOf } from '../theory/keys';
import { lineFor, writeLine, type Density } from '../theory/lines';
import { SAME } from '../theory/spans';
import { heardShare, isLine, pitchRange } from './heard';
import { newSongJobs, type Made, type Run, type Seeds, type SongJob } from './jobs';
import { between, loudness, replacedOn } from './levels';
import { chordRow, hasWords, type BaseRequest } from './request';
import { splitSound, type MakeHandlers, type MakeTools } from './run';
import { askedNotes, beatSeconds, NEAR, songHead, songStarts } from './songs';
import { activeTake, musicClips, soloTrack } from './takes';
import { tunesFor, withTune, type TuneChoice } from './tunes';

/** Takes when nothing else is said: two or three of four come out clean. */
export const SOLO_TAKES = 4;

/**
 * How hard the style pulls. Less than for a band: pulled harder the drums turn into voices and
 * basses more often than not.
 */
const SOLO_PULL = 1.6;

/** Drums need time to settle on being drums: bars of their song at least, run-up included. */
const DRUM_BARS = 12;

export interface SoloOptions extends Seeds {
	run: Run;
	kind: StemKind;
	/** The words for the model: Track.style. */
	style: string;
	/** The track it is made for; absent: the first of its kind. Its level is set by what plays there. */
	trackId?: string;
	/**
	 * What it plays, for each section of the run in beats from that section's start (linesOf()). Notes
	 * before the first one's start are its pick-up. Absent: a line from the chords, and for a
	 * voice the sections' own tunes. Drums have none: a score can't hold them.
	 */
	lines?: readonly (readonly Note[])[];
	/**
	 * What a voice sings where the person has written no tune: when absent, what the band's singer is
	 * heard with, as the band plays to that.
	 */
	tune?: TuneChoice;
	density?: Density;
	/** Another number, another tune: of the line written for a `lead`. */
	lineSeed?: number;
	/**
	 * Bars to get going, which are not heard. Absent: one in the middle of the song and for a
	 * pick-up, more for drums.
	 */
	leadBars?: number;
	base?: BaseRequest;
}

/** nothing-to-sing: no words and no tune. nothing-to-play: no chords and no notes. */
export type SoloProblem = 'nothing-to-sing' | 'nothing-to-play';

export function soloProblem(
	p: Project,
	{ run, kind, lines }: Pick<SoloOptions, 'run' | 'kind' | 'lines'>
): SoloProblem | null {
	const sections = p.sections.slice(run.first, run.last + 1);
	const written = lines?.some((l) => l.length) ?? false;
	if (kind === 'drums' || written) return null;
	if (kind === 'vocals')
		return sections.some((s) => hasWords(s) || s.melody.length) ? null : 'nothing-to-sing';
	return sections.some((s) => s.chords.some((c) => c.chord)) ? null : 'nothing-to-play';
}

/** Quarter notes before a bar line in which a note is meant for it: half of the score's sixteenth. */
const JUST_BEFORE = 0.125;

export function soloJobs(p: Project, selection: Selection, options: SoloOptions): SongJob[] {
	const { run, kind, style, density, lineSeed, base, seeds, takes = SOLO_TAKES } = options;
	const { tune = 'same', trackId } = options;
	const meter = p.meter;
	const bar = beatsPerBar(meter);
	const lines = options.lines && inRange(options.lines, kind);
	const pickUp = (lines?.[0] ?? []).filter(
		// one that is over by the bar line can't be written after it
		(n) => n.start < -JUST_BEFORE + NEAR || (n.start < 0 && n.start + n.length < SAME)
	);
	const line = lineFor(kind);
	const sung = kind === 'vocals';
	const least = run.first > 0 || pickUp.length ? 1 : 0;
	const bars = p.sections.slice(run.first, run.last + 1).reduce((sum, s) => sum + s.bars, 0);
	const leadBars =
		options.leadBars ?? (line === 'drums' ? Math.max(least, DRUM_BARS - bars) : least);
	// a pick-up is written once, in the bar before: held over the bar line it is tied, not struck again
	const written = lines?.map((l, i) =>
		i === 0 && leadBars ? l.filter((n) => !pickUp.includes(n)) : l
	);
	return newSongJobs(
		p,
		run,
		{
			kind: 'solo',
			stem: kind,
			style,
			sung,
			voices: (seed) => {
				const guides = sung && !lines ? tunesFor(p, tune, seed) : [];
				return (s, i) => {
					const end = s.bars * bar;
					const before = i === -1 ? pickUp.map((n) => ({ ...n, start: n.start + end })) : [];
					const given = i < 0 ? before : written?.[i];
					if (sung)
						return {
							vocal: given ? [...given] : withTune(s, guides[run.first + i]).melody,
							ins: []
						};
					if (line === 'drums') return { vocal: [], ins: [] };
					// in the bar before the person's own line the instrument plays along, or has its pick-up
					const own = given?.length || (given && i >= 0) ? given : null;
					const how = { key: keyOf(p.key), meter, density, seed: lineSeed };
					const ins = own ?? writeLine(line ?? 'lead', chordRow([s], meter), how);
					return { vocal: [], ins: [...ins] };
				};
			},
			chords: !sung && line !== 'drums',
			strength: (s) => ({
				style: SOLO_PULL,
				// without words there is nothing for a pull of their own
				lyrics: sung ? (s.strength ?? p.strength).lyrics : SOLO_PULL
			}),
			selection,
			leadBars,
			replaces: replacedOver(p, run, kind, trackId),
			base
		},
		{ seeds, takes }
	);
}

/** What a new part takes the place of, on the track placeMade() will put it on. */
function replacedOver(p: Project, run: Run, kind: StemKind, trackId?: string) {
	const track = soloTrack(p, kind, trackId);
	return p.sections.slice(run.first, run.last + 1).map((s) => {
		const clip = track && musicClips(track, s, p.meter)[0];
		return clip ? replacedOn(clip, p.tempo) : null;
	});
}

/** The lines, all together, in the octave the instrument is written in: a hummed bass is one too high. */
function inRange(lines: readonly (readonly Note[])[], kind: StemKind): Note[][] {
	const range = writtenRange(kind);
	const { octaves } = range ? placeOctave(lines.flat(), range) : { octaves: 0 };
	return lines.map((l) => l.map((n) => ({ ...n, pitch: n.pitch + 12 * octaves })));
}

/**
 * The notes a track has over a run, for each section: of MIDI takes, and of recordings whose notes
 * were heard. What begins less than a bar before the run is the first section's pick-up. A take's
 * notes count from the start of its sound, as `from` does.
 */
export function linesOf(p: Project, trackId: string, run: Run): Note[][] {
	const starts = sectionStarts(p);
	const bar = beatsPerBar(p.meter);
	const lines: Note[][] = Array.from({ length: run.last - run.first + 1 }, () => []);
	for (const clip of p.tracks.find((t) => t.id === trackId)?.clips ?? []) {
		const take = activeTake(clip);
		const section = p.sections.findIndex((s) => s.id === clip.sectionId);
		if (!take || (clip.sectionId !== null && section < 0)) continue;
		const start = (section < 0 ? 0 : starts[section]) + clip.start;
		const zero = start - take.from / secondsPerBeat(p.tempo);
		for (const n of take.notes) {
			const at = zero + n.start;
			// neither what was cut off the clip nor what is not over the run
			if (at < start - 1e-6 || at >= start + clip.length || at < starts[run.first] - bar) continue;
			if (at >= starts[run.last + 1]) continue;
			const i = Math.max(
				run.first,
				starts.findLastIndex((s) => s <= at + 1e-6)
			);
			const length = Math.min(n.length, start + clip.length - at);
			lines[i - run.first].push({ ...n, start: at - starts[i], length });
		}
	}
	return lines.map((l) => l.sort((a, b) => a.start - b.start));
}

// ------------------------------------------------------------------------------------ how it came out

/**
 * What the splitters file an instrument under. They tell voices and drums from everything else well
 * enough; a plucked bass or a piano alone ends up with the guitars as often as not.
 */
const FILED_AS: Record<StemKind, readonly StemKind[]> = {
	vocals: ['vocals'],
	drums: ['drums'],
	bass: ['bass', 'guitar', 'other'],
	guitar: ['guitar', 'other', 'piano'],
	piano: ['piano', 'guitar', 'other'],
	keys: ['other', 'piano', 'guitar'],
	strings: ['other', 'guitar', 'piano'],
	lead: ['guitar', 'other', 'piano'],
	other: ['other', 'guitar', 'piano'],
	recording: ['other', 'guitar', 'piano']
};

const energy = (planar: Float32Array) => planar.reduce((sum, x) => sum + x * x, 0);

/**
 * How much of a sound is one instrument of a kind: the largest of the stems it may be filed under.
 * Not their sum: a bass with a guitar beside it is no bass alone.
 */
export function ownShare(
	kind: StemKind,
	stems: readonly { kind: StemKind; audio: Float32Array }[]
): number {
	const sizes = stems.map((s) => ({ kind: s.kind, size: energy(s.audio) }));
	const all = sizes.reduce((sum, s) => sum + s.size, 0);
	const own = sizes.filter((s) => FILED_AS[kind].includes(s.kind)).map((s) => s.size);
	return all > 0 ? Math.max(0, ...own) / all : 0;
}

/** How far off its own tempo a song plays: 0.01 is 1 %. `tempo`: the project's, whose the fit is. */
export const driftOf = (song: Pick<Song, 'fit' | 'request'>, tempo: number): number =>
	Math.abs((song.fit.rate * (songHead(song)?.tempo ?? tempo)) / tempo - 1);

/**
 * How well a take came out, 0..1, all that is known of it in one: how much of it is the instrument
 * (what is not known counts as all), whether its line is heard, how sure its beats are and how steady.
 */
export function scoreOf({ fit, outcome }: Pick<Song, 'fit' | 'outcome'>, drift: number): number {
	const { share, heard } = outcome;
	// half a percent can be stretched unheard; two is another tempo
	const steady = 1 - 0.5 * Math.min(1, Math.max(0, (drift - 0.005) / 0.015));
	// a line heard where the fit has it says that the fit is right, whatever the beats say; one that
	// is not heard is worse than anything else that can be wrong
	const line = heard === null ? null : isLine(heard);
	const sure = Math.max(fit.confidence, line ?? 0);
	return (share ?? 1) * (0.5 + 0.5 * sure) * steady * (0.1 + 0.9 * (line ?? 1));
}

const withOutcome = (made: Made, outcome: Partial<Outcome>): Made => ({
	...made,
	song: { ...made.song, outcome: { ...made.song.outcome, ...outcome } }
});

/**
 * How much of its line a take plays, into its song's outcome. The splitter isn't needed for it, nor
 * the GPU. Drums have no line, and what can't be listened to stays unknown.
 */
export async function listenTo(
	{ analysis, sounds }: Pick<MakeTools, 'analysis' | 'sounds'>,
	made: Made,
	h: MakeHandlers = {},
	signal?: AbortSignal
): Promise<Made> {
	const [{ kind }] = made.stems;
	const start = songStarts(made.song, { beats: 4, unit: 4 })[made.made.first];
	const notes = (['vocal', 'ins'] as const)
		.flatMap((voice) => askedNotes(made.song, voice))
		.filter((n) => n.start >= start - NEAR);
	if (!notes.length) return made;
	h.onStep?.('fit');
	const [own] = made.assets;
	try {
		const sound = { channels: await sounds.readSound(own.id, 0, own.frames), sampleRate: 48000 };
		const { track } = await analysis.hear(sound, { range: pitchRange(kind) }, { signal });
		return withOutcome(made, { heard: heardShare(track, notes, made.fit, made.tempo) });
	} catch (err) {
		if (err instanceof CancelledError) throw err;
		// the take is there all the same: nobody knows how good it is, that is all
		console.warn('A take could not be listened to.', err);
		return made;
	}
}

/**
 * How much of a take is its own instrument, by the splitter, into its song's outcome. `clean`: the
 * take plays only what the splitter files under its instrument; the song keeps the sound as it was
 * made.
 */
export async function checkSolo(
	tools: MakeTools,
	made: Made,
	{ clean = false }: { clean?: boolean } = {},
	h: MakeHandlers = {},
	signal?: AbortSignal
): Promise<Made> {
	const [stem] = made.stems;
	const own = made.assets[0];
	const parts = await splitSound(tools, own, 0, own.frames, h, signal);
	// the bar of run-up and what rings on after the end are not heard
	const starts = songStarts(made.song, { beats: 4, unit: 4 });
	const [from, to] = [starts[made.made.first], starts[made.made.last + 1]].map((beat) =>
		Math.min(own.frames, Math.max(0, Math.round(beatSeconds(made.fit, beat, made.tempo) * 48000)))
	);
	const share = ownShare(
		stem.kind,
		parts.map(({ kind, audio }) => {
			const n = audio.length / 2;
			const part = new Float32Array(2 * (to - from));
			part.set(audio.subarray(from, to));
			part.set(audio.subarray(n + from, n + to), to - from);
			return { kind, audio: part };
		})
	);
	const checked = withOutcome(made, { share });
	if (!clean) return checked;
	h.onStep?.('store');
	const sum = new Float32Array(2 * own.frames);
	for (const { kind, audio } of parts)
		if (FILED_AS[stem.kind].includes(kind)) for (let i = 0; i < sum.length; i++) sum[i] += audio[i];
	const asset = await tools.sounds.writeSound(sum, 2);
	// without what the splitter took away it is a little quieter
	const levels = stem.levels?.map((was, i) => {
		const level = was && loudness(between(sum, made.fit, [starts[i], starts[i + 1]], made.tempo));
		return was && level !== null ? { ...was, level, uncleaned: was.uncleaned ?? was.level } : null;
	});
	return { ...checked, assets: [own, asset], stems: [{ ...stem, asset, levels }] };
}
