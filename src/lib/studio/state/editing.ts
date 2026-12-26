// Every edit the studio knows, by name: what the tabs call. Each is one step to undo, the edits of
// one thing in quick succession together (a fader dragged, words typed), and does nothing while the
// project can only be looked at. All give whether something changed.

import {
	beatsPerBar,
	newId,
	sectionStarts,
	type ChordSpan,
	type Fit,
	type Meter,
	type Note,
	type OnIt,
	type Project,
	type SectionKind,
	type StemKind,
	type Strength,
	type TagStrength
} from '../model';
import {
	addSection,
	copySection,
	bringBack,
	moveSection,
	newSection,
	removeSection,
	resizeSection,
	setMeter,
	setTempo,
	splitSection
} from '../make/sections';
import { gainFor, type SoundReader } from '../make/levels';
import type { TagWeight } from '../make/strong-tags';
import { addTrack, chooseTake, correctFit, newTrack, useSong } from '../make/takes';
import type { Run } from '../make/jobs';
import type { Progression } from '../theory/progressions';
import { TEMPO_RANGE } from '../theory/check';
import * as edits from './edits';
import type { StudioDocument } from './document.svelte';
import { linesOfTake } from './orders';
import { placeTune } from './placing';
import { clampTo } from './settings';

/**
 * Labels of the steps, for "Undo: …": keys of the texts (texts.ts has them under `edit.`), those
 * of what jobs made and what came in among them.
 */
export const EDIT_LABELS = [
	'name',
	'style',
	'strength',
	'tempo',
	'meter',
	'key',
	'transpose',
	'section.add',
	'section.copy',
	'section.move',
	'section.remove',
	'section.back',
	'section.bars',
	'section.split',
	'section.kind',
	'section.strength',
	'lyrics',
	'chords',
	'tune',
	'track.add',
	'track.remove',
	'track.move',
	'track.name',
	'track.on',
	'track.style',
	'level',
	'pan',
	'mute',
	'solo',
	'mix',
	'clip.move',
	'clip.trim',
	'clip.copy',
	'clip.split',
	'clip.remove',
	'clip.gain',
	'clip.fade',
	'take.choose',
	'take.keep',
	'take.remove',
	'take.nudge',
	'take.fit',
	'song.use',
	'song.remove',
	'notes',
	'instrument',
	'record',
	'import',
	'made.song',
	'made.sections',
	'made.stem',
	'made.split',
	'made.notes',
	'made.measure'
] as const;
export type EditLabel = (typeof EDIT_LABELS)[number];

export class Editing {
	/** For each clip what it was asked to play last. */
	private readonly asked = new Map<string, symbol>();
	/**
	 * Strengths of tags that left the style line since its field was entered: a tag is gone while
	 * it is being retyped, and has its strength again once it is there.
	 */
	private readonly left = new Map<string, TagStrength>();

	constructor(
		private readonly doc: StudioDocument,
		private readonly sounds: SoundReader
	) {}

	private do(label: EditLabel, change: (p: Project) => Project, thing?: string): boolean {
		return this.doc.edit(label, change, thing);
	}

	/** A drag has ended, a field was left: the next edit of the same thing is a step of its own. */
	end() {
		this.left.clear();
		this.doc.endStep();
	}

	// -------------------------------------------------------------------------------- the song

	/** '' has no name: the page says "Untitled". */
	setName(name: string) {
		return this.do('name', (p) => edits.setSong(p, { name }), 'name');
	}

	/** The style line: tags in English, with commas between. */
	setStyle(style: string) {
		for (const s of this.doc.project.strongTags ?? []) this.left.set(s.tag, s);
		return this.do('style', (p) => edits.setStyle(p, style, [...this.left.values()]), 'style');
	}

	/** How much more one of the style's tags shall be heard; false: three others are already. */
	setTagStrength(tag: string, weight: TagWeight) {
		this.left.clear();
		return this.do('strength', (p) => edits.setTagStrength(p, tag, weight));
	}

	setStrength(strength: Partial<Strength>) {
		return this.do(
			'strength',
			(p) => edits.setSongStrength(p, { ...p.strength, ...strength }),
			'strength'
		);
	}

	/** Whole quarter notes a minute, 40 to 220. What is there is stretched to it. */
	setTempo(tempo: number) {
		const to = Math.round(clampTo(tempo, TEMPO_RANGE));
		return this.do('tempo', (p) => setTempo(p, to), 'tempo');
	}

	setMeter(meter: Meter) {
		return this.do('meter', (p) => setMeter(p, meter));
	}

	/** Another name for the key; the chords stay as they are. */
	setKey(key: string) {
		return this.do('key', (p) => edits.setKey(p, key));
	}

	/** The whole song to another key: chords, tunes and MIDI. */
	transpose(key: string) {
		return this.do('transpose', (p) => edits.transposeSong(p, key));
	}

	setMasterLevel(db: number) {
		return this.do('level', (p) => edits.setSong(p, { masterLevel: db }), 'master');
	}

	// -------------------------------------------------------------------------------- sections

	/** A new section, silent and without chords, at a place between the others; its id, or null. */
	addSection(kind: SectionKind, bars = 8, at?: number): string | null {
		const section = newSection(kind, bars, this.doc.project.meter);
		return this.do('section.add', (p) => addSection(p, section, at)) ? section.id : null;
	}

	/** Once more with all that is on it, behind it or at a place; the copy's id, or null. */
	copySection(id: string, at?: number): string | null {
		const before = new Set(this.doc.project.sections.map((s) => s.id));
		if (!this.do('section.copy', (p) => copySection(p, id, at))) return null;
		return this.doc.project.sections.find((s) => !before.has(s.id))?.id ?? null;
	}

	/** `to`: its index once it is there. */
	moveSection(id: string, to: number) {
		return this.do('section.move', (p) => moveSection(p, id, to), `move ${id}`);
	}

	/** What was deleted, from an earlier state of the project: studio.lastWith(). */
	bringBack(was: Project, ids: readonly string[]) {
		return this.do('section.back', (p) => bringBack(p, was, ids));
	}

	removeSection(id: string) {
		return this.do('section.remove', (p) => removeSection(p, id));
	}

	resizeSection(id: string, bars: number) {
		return this.do('section.bars', (p) => resizeSection(p, id, bars), `bars ${id}`);
	}

	/** In two before bar `bar`, counted from 0. */
	splitSection(id: string, bar: number) {
		return this.do('section.split', (p) => splitSection(p, id, bar));
	}

	setSectionKind(id: string, kind: SectionKind) {
		return this.do('section.kind', (p) => edits.setSection(p, id, { kind }));
	}

	setLyrics(id: string, lyrics: string) {
		return this.do('lyrics', (p) => edits.setSection(p, id, { lyrics }), `lyrics ${id}`);
	}

	/** Of one section; null: the song's own again. */
	setSectionStrength(id: string, strength: Strength | null) {
		return this.do(
			'section.strength',
			(p) => edits.setSectionStrength(p, id, strength),
			strength ? `strength ${id}` : undefined
		);
	}

	/** The same for all sections of a run. */
	setRunStrength(run: Run, strength: Strength | null) {
		return this.do(
			'section.strength',
			(p) => edits.setRunStrength(p, run, strength),
			strength ? `strength ${run.first} ${run.last}` : undefined
		);
	}

	// -------------------------------------------------------------------------------- chords, tunes

	/** One chord ("Am", '' for none) on beats [from, to) of a section. */
	setChord(id: string, from: number, to: number, chord: string) {
		return this.do(
			'chords',
			(p) => edits.setChordAt(p, id, from, to, chord),
			`chord ${id} ${from}`
		);
	}

	/** All of a section's chords, cut or repeated to its length. */
	setChords(id: string, chords: readonly ChordSpan[]) {
		return this.do('chords', (p) => edits.setSectionChords(p, id, chords));
	}

	/** One of theory/progressions.ts, in the song's key, over the section's bars. */
	applyProgression(id: string, progression: Progression) {
		return this.do('chords', (p) => edits.useProgression(p, id, progression));
	}

	/** A section's tune, in quarter notes from its start; none: the model finds one. */
	setTune(id: string, notes: readonly Note[]) {
		return this.do('tune', (p) => edits.setMelody(p, id, notes), `tune ${id}`);
	}

	/** What a take plays, once its notes were found, as the tune of the sections under it. */
	useAsTune(takeId: string) {
		return this.do('tune', (p) => {
			const starts = sectionStarts(p);
			const lines = linesOfTake(p, takeId, { first: 0, last: p.sections.length - 1 });
			const line = (lines ?? []).flatMap((notes, i) =>
				notes.map((n) => ({ ...n, start: Math.max(0, n.start + starts[i]) }))
			);
			return line.length ? placeTune(p, line, 0) : p;
		});
	}

	// -------------------------------------------------------------------------------- tracks

	/** A track with nothing on it; its id, or null. An empty name is its kind's. */
	addTrack(kind: StemKind, name = ''): string | null {
		const track = newTrack(kind, this.doc.project.style, name);
		return this.do('track.add', (p) => addTrack(p, track)) ? track.id : null;
	}

	removeTrack(id: string) {
		return this.do('track.remove', (p) => edits.removeTrack(p, id));
	}

	moveTrack(id: string, to: number) {
		return this.do('track.move', (p) => edits.moveTrack(p, id, to), `move ${id}`);
	}

	setTrackName(id: string, name: string) {
		return this.do('track.name', (p) => edits.setTrack(p, id, { name }), `name ${id}`);
	}

	/** The words for the model when this stem is made alone. */
	setTrackOn(id: string, on: OnIt) {
		return this.do('track.on', (p) => edits.setTrack(p, id, { on }));
	}

	setTrackStyle(id: string, style: string) {
		return this.do('track.style', (p) => edits.setTrack(p, id, { style }), `style ${id}`);
	}

	/** dB, -60 (silence) to 6. */
	setLevel(id: string, db: number) {
		return this.do('level', (p) => edits.setTrack(p, id, { level: db }), `level ${id}`);
	}

	/** -1 left to 1 right. */
	setPan(id: string, pan: number) {
		return this.do('pan', (p) => edits.setTrack(p, id, { pan }), `pan ${id}`);
	}

	setMute(id: string, mute: boolean) {
		return this.do('mute', (p) => edits.setTrack(p, id, { mute }));
	}

	/** `only`: and no other one. */
	setSolo(id: string, solo: boolean, { only = false }: { only?: boolean } = {}) {
		return this.do('solo', (p) => {
			const q = edits.setTrack(p, id, { solo });
			return only
				? q.tracks.reduce((r, t) => (t.id === id ? r : edits.setTrack(r, t.id, { solo: false })), q)
				: q;
		});
	}

	// -------------------------------------------------------------------------------- clips

	/** To a beat of the song, and to another track if one is named. Snap it before: snap(). */
	moveClip(id: string, at: number, trackId?: string) {
		return this.do('clip.move', (p) => edits.moveClip(p, id, at, trackId), `clip ${id}`);
	}

	/** Once more, with all its takes, at a beat of the song; the copy's id, or null. */
	copyClip(id: string, at: number, trackId?: string): string | null {
		const copy = newId();
		const change = (p: Project) => edits.copyClip(p, id, at, { trackId, copy });
		return this.do('clip.copy', change) ? copy : null;
	}

	/** From one beat of the song to another; what it plays stays where it is. */
	trimClip(id: string, from: number, to: number) {
		return this.do('clip.trim', (p) => edits.trimClip(p, id, from, to), `trim ${id}`);
	}

	splitClip(id: string, at: number) {
		return this.do('clip.split', (p) => edits.splitClip(p, id, at));
	}

	/** One over several sections as one for each, so that each moves with its own. */
	cutAtSections(id: string) {
		return this.do('clip.split', (p) => edits.cutAtSections(p, id));
	}

	removeClip(id: string) {
		return this.do('clip.remove', (p) => edits.removeClip(p, id));
	}

	/** dB, -24 to 12. */
	setClipGain(id: string, db: number) {
		return this.do('clip.gain', (p) => edits.setClip(p, id, { gain: db }), `gain ${id}`);
	}

	/** Seconds. */
	setClipFades(id: string, fades: { fadeIn?: number; fadeOut?: number }) {
		return this.do('clip.fade', (p) => edits.setClip(p, id, fades), `fade ${id}`);
	}

	/** The nearest bar line, or beat, to a beat of the song. */
	snap(beat: number, to: 'bar' | 'beat' = 'bar'): number {
		const { meter } = this.doc.project;
		const step = to === 'bar' ? beatsPerBar(meter) : 4 / meter.unit;
		return Math.max(0, Math.round(beat / step) * step);
	}

	// -------------------------------------------------------------------------------- takes

	/**
	 * The take a clip plays; null: silence. A part made alone is turned up or down to be as loud as
	 * what it takes the place of, which is measured first: some tenths of a second. If the clip was
	 * given another one meanwhile, by whatever way, that stays.
	 */
	async chooseTake(clipId: string, takeId: string | null): Promise<boolean> {
		const { project } = this.doc;
		const asked = Symbol();
		this.asked.set(clipId, asked);
		const was = edits.findClip(project, clipId)?.clip.active;
		if (was === takeId) return false;
		const gain = await gainFor(this.sounds, project, clipId, takeId);
		if (this.asked.get(clipId) !== asked) return false;
		return this.do('take.choose', (p) => {
			const clip = edits.findClip(p, clipId)?.clip;
			return clip && clip.active === was ? chooseTake(p, clipId, takeId, gain) : p;
		});
	}

	keepTake(takeId: string, kept: boolean) {
		return this.do('take.keep', (p) => edits.keepTake(p, takeId, kept));
	}

	removeTake(takeId: string) {
		return this.do('take.remove', (p) => edits.removeTake(p, takeId));
	}

	/** Heard later (above 0) or earlier, seconds; one the model made with all of its song. */
	nudgeTake(takeId: string, seconds: number) {
		return this.do('take.nudge', (p) => edits.nudgeTake(p, takeId, seconds), `nudge ${takeId}`);
	}

	/** The song of a take the model made, so many times faster: 1.001 is a thousandth. */
	speedTake(takeId: string, faster: number) {
		return this.do('take.fit', (p) => edits.speedTake(p, takeId, faster), `speed ${takeId}`);
	}

	/** The notes of a take, corrected; in quarter notes from the start of its sound. */
	setNotes(takeId: string, notes: Note[]) {
		return this.do('notes', (p) => edits.setNotes(p, takeId, notes), `notes ${takeId}`);
	}

	/** What a MIDI take is played on (audio/instruments.ts). */
	setInstrument(takeId: string, instrument: string) {
		return this.do('instrument', (p) => edits.setInstrument(p, takeId, instrument));
	}

	// -------------------------------------------------------------------------------- songs

	/** A song of the band is what plays in some sections, or wherever it has music. */
	useSong(songId: string, sectionIds?: readonly string[]) {
		return this.do('song.use', (p) => useSong(p, songId, sectionIds));
	}

	/** Where the beats of a song are, set by hand: all that was cut from it moves along. */
	correctFit(songId: string, fit: Pick<Fit, 'offset' | 'rate'>) {
		return this.do('take.fit', (p) => correctFit(p, songId, fit), `fit ${songId}`);
	}

	/** Forgets a song the model made, with every take of it, to have its room in storage back. */
	removeSong(songId: string) {
		return this.do('song.remove', (p) => edits.removeSong(p, songId));
	}
}
