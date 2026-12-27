// Files that are brought in: which of them the studio takes and as what, by their names, and the ways
// to bring one into the song's time and key, from what was measured of it.

import type { MidiFile } from '../../audio/midi';
import { setTempo } from '../../make/sections';
import type { Project, StemKind } from '../../model';
import { cutAtSections, findTake, fitSound, startAtBeat, transposeSong } from '../../state/edits';
import { placeMidi, type MidiPick } from '../../state/placing';
import type { Measured } from '../../state/recipes';
import { keyOf } from '../../theory/keys';
import { TEMPO_RANGE } from '../../theory/check';

export type FileKind = 'sound' | 'midi';

const SOUNDS = /\.(wav|wave|mp3|m4a|aac|flac|ogg|oga|opus|aif|aiff|webm)$/i;
const MIDI = /\.(mid|midi|kar)$/i;

/** By its name first: browsers give MIDI and FLAC other types, or none. */
export function fileKind({ name, type }: { name: string; type: string }): FileKind | null {
	if (MIDI.test(name) || /^audio\/(x-)?midi?$/i.test(type)) return 'midi';
	return SOUNDS.test(name) || type.startsWith('audio/') ? 'sound' : null;
}

/** For `accept` of a file field. */
export const ACCEPT: Record<FileKind, string> = {
	sound: 'audio/*,.wav,.mp3,.m4a,.flac,.ogg,.opus,.aif,.aiff',
	midi: '.mid,.midi,audio/midi,audio/x-midi'
};

/**
 * Whether something that is dragged over the page may be for the timeline. Until it is dropped the
 * browser says no more than its type; '' may be a MIDI file. A song file of the studio (a ZIP) is
 * somebody else's.
 */
export function mayBeOurs(items: Iterable<{ kind: string; type: string }>): boolean {
	return [...items].some(
		(i) => i.kind === 'file' && (i.type === '' || i.type.startsWith('audio/'))
	);
}

/** Words in the names people and programs give their stems. The first that fits. */
const NAMED: readonly [RegExp, StemKind][] = [
	[/drum|beat|perc|kick|snare|hi-?hat|trumm|ударн|барабан/, 'drums'],
	[/(?:^|[^a-z]|sub)bas(?:s(?:line|guitar)?)?(?![a-z])|(?:^|[^а-яіїєґ])бас(?![а-яіїєґ])/, 'bass'],
	[/vocal|vox|voice|sång|sing|acapp?ella|a cappella|вокал|голос/, 'vocals'],
	[/guitar|gtr|gitarr|гітар/, 'guitar'],
	[/piano|klaver|фортеп|піано/, 'piano'],
	[/synth|keys|organ|rhodes|wurli|pad|клавіш|синт/, 'keys'],
	[/string|violin|viola|cello|stråk|fiol|струнн|скрипк/, 'strings'],
	[/lead|solo|flute|sax|trumpet|соло/, 'lead']
];

/** What a file most likely is: "Song_BASS_final.wav" is a bass. 'other' when it doesn't say. */
export const kindOfName = (name: string): StemKind =>
	NAMED.find(([words]) => words.test(name.toLowerCase()))?.[1] ?? 'other';

export interface TempoChoice {
	/** Quarter notes a minute, as measured. */
	tempo: number;
	/** What the song would be set to, to go at the file's speed; null: it can't. */
	whole: number | null;
	/** How many times faster the file must play to keep the song's tempo. */
	rate: number;
	/** So much faster or slower that it will be heard: more than a tenth. */
	far: boolean;
}

/** The measured tempo and its half and double, the one nearest to the song's first. */
export function tempoChoices(m: Pick<Measured, 'tempo' | 'others'>, song: number): TempoChoice[] {
	const all = [...new Set([m.tempo, ...m.others])].filter((t) => t > 0);
	const off = (t: number) => Math.abs(Math.log2(song / t));
	return all
		.sort((a, b) => off(a) - off(b))
		.map((tempo) => {
			const whole = Math.round(tempo);
			const [least, most] = TEMPO_RANGE;
			const rate = song / tempo;
			return {
				tempo,
				whole: whole >= least && whole <= most ? whole : null,
				rate,
				far: Math.abs(rate - 1) > 0.1
			};
		});
}

/** From this confidence on a measurement is told as a fact, from the lower one as a guess. */
export const SURE = 0.7;
export const LIKELY = 0.35;

/** Whether a file in one key goes with a song in another: they have the same notes. */
export const sameNotes = (a: string, b: string): boolean =>
	keyOf(a).signature === keyOf(b).signature;

/** Whether it looks like the whole of a song's tune: one note at a time, in a voice's range. */
function isLine(notes: MidiFile['tracks'][number]['notes']): boolean {
	const sorted = [...notes].sort((a, b) => a.start - b.start);
	const over = sorted.filter((n, i) => i > 0 && n.start < sorted[i - 1].start + 0.05).length;
	return over <= 0.05 * notes.length;
}

/** What to do with each track of a MIDI file until the person says otherwise: the line named as the tune is it. */
export function usualPicks(tracks: MidiFile['tracks']): MidiPick[] {
	const named = tracks.findIndex(
		(t) => /melod|vocal|vox|voice|lead|sång|вокал|мелод/i.test(t.name) && isLine(t.notes)
	);
	return tracks.map((_, track) =>
		track === named ? { track, to: 'tune' } : { track, to: 'track' }
	);
}

// ------------------------------------------------------------------------------------ into the song

/**
 * as-is: at its own speed, from where it was put; stretch: in the song's tempo; song: the song in
 * its tempo, or as near as whole beats a minute come.
 */
export type TimeChoice = 'as-is' | 'stretch' | 'song';

export interface SoundChoice {
	kind: StemKind;
	time: TimeChoice;
	/** The sound's own tempo, and where its first beat is, in seconds. */
	tempo: number;
	firstBeat: number;
	/** The song moved to this key; null: it stays in its own. */
	key: string | null;
	/** Cut where sections begin, so that each part goes with its section. */
	cut: boolean;
}

/** The project with a file's sound, already in it as a clip of its own, brought in as chosen. */
export function withSound(
	p: Project,
	{ trackId, clipId, takeId }: { trackId: string; clipId: string; takeId: string },
	c: SoundChoice
): Project {
	const take = findTake(p, takeId)?.take;
	const assetId = take?.assetId;
	if (!assetId) return p;
	// one that was cut or moved since keeps its place, a new one begins with its first beat
	const fresh = take.from === 0 && take.fit === null;
	let q: Project = {
		...p,
		tracks: p.tracks.map((t) =>
			t.id === trackId && t.kind !== c.kind ? { ...t, kind: c.kind } : t
		)
	};
	if (c.time === 'song') q = setTempo(q, wholeTempo(c.tempo));
	if (c.time !== 'as-is') {
		const rate = q.tempo / c.tempo;
		q = fitSound(q, assetId, { offset: c.firstBeat, rate, confidence: 1 });
		if (fresh) q = startAtBeat(q, takeId);
	} else if (take.fit) q = fitSound(q, assetId, null);
	if (c.key !== null) q = transposeSong(q, c.key);
	return c.cut ? cutAtSections(q, clipId) : q;
}

export interface MidiChoice {
	/** null: left out. */
	picks: readonly (MidiPick['to'] | null)[];
	/** Quarter notes from the song's start where its first bar goes. */
	at: number;
	/** The song's from then on; null: as it is. */
	tempo: number | null;
	/** The song is moved to this key; null: it stays. */
	key: string | null;
	/** The track of the song for a stem that comes alone; null: each gets one of its own. */
	trackId?: string | null;
}

/** A MIDI file's tracks in the project, bar for bar, as one change. */
export function withMidi(p: Project, midi: MidiFile, c: MidiChoice): Project {
	const alone = c.picks.filter((to) => to === 'track').length === 1;
	const picks = c.picks.flatMap((to, track): MidiPick[] => {
		if (!to) return [];
		return to === 'tune' ? [{ track, to }] : [{ track, to, trackId: alone ? c.trackId : null }];
	});
	// before the file's own notes are there, which are in that key already
	const moved = c.key === null ? p : transposeSong(p, c.key);
	const { project } = placeMidi(moved, midi.tracks, picks, c.at);
	return c.tempo === null ? project : setTempo(project, wholeTempo(c.tempo));
}

export const wholeTempo = (tempo: number): number =>
	Math.max(TEMPO_RANGE[0], Math.min(TEMPO_RANGE[1], Math.round(tempo)));
