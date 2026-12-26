// Playing: the song as it is, its chords where nothing is made yet, one take or another in its
// place, and single chords and lines by themselves. One player for all tabs.

import { untrack } from 'svelte';
import {
	secondsPerBeat,
	sectionStarts,
	type ChordSpan,
	type Clip,
	type Note,
	type Project,
	type Take
} from '../model';
import { NO_LEVEL, type Level } from '../audio/meters';
import { Player, type Levels, type PlayState } from '../audio/player';
import { Preview, type ChordsOptions, type NotesOptions } from '../audio/preview';
import type { SampleSource } from '../audio/sound';
import type { AudioHost } from '../audio/context';
import type { InstrumentId } from '../audio/instruments';
import type { Run } from '../make/jobs';
import { gainFor, type SoundReader } from '../make/levels';
import { chooseTake, soloTakes, useSong } from '../make/takes';
import { chordPitches, parseChord } from '../theory/chords';
import { voiceChords } from '../theory/voicing';
import type { StudioDocument } from './document.svelte';
import { findTake, playsSomething, sectionAt } from './edits';
import { asStudioError, type StudioError } from './errors';
import { Frames } from './frames';
import { guidedSections, withGuide } from './guide';
import type { GuideMode, StudioSettings } from './settings';
import type { Setup } from './setup.svelte';
import type { Tunes } from './tunes.svelte';
import type { View } from './view.svelte';

export type LoopMode = 'off' | 'section' | 'song';

/** Another take, or another song, heard in place of what is chosen. */
export type Audition =
	| { type: 'take'; takeId: string; /** Without the other tracks. */ alone: boolean }
	/** On all sections it has music for, or some. */
	| { type: 'song'; songId: string; sectionIds?: readonly string[] };

const NOTHING: Levels = { tracks: new Map(), master: NO_LEVEL, limited: 0 };

export class Transport {
	readonly player: Player;
	private readonly preview: Preview;
	private readonly frames: Frames;
	private readonly doc: StudioDocument;
	private readonly setup: Setup;
	private readonly view: View;
	private readonly tunes: Tunes;
	private readonly sounds: SoundReader;
	/** The beat that is heard, in every frame while it plays. */
	onBeat: (beat: number) => void = () => {};
	/** What else is done to what the player gets (hearThrough()). */
	private through: readonly ((p: Project) => Project)[] = [];

	/** starting: its first sounds are being read; counting: the clicks before it. */
	state = $state<PlayState>('stopped');
	readonly playing = $derived(this.state !== 'stopped');
	/** Quarter notes from the song's start: a new value every frame while it plays. */
	at = $state(0);
	/** Beats left of a count-in; null: none. */
	countdown = $state<number | null>(null);
	/** What stopped it, or a sound that could not be read. Gone with the next play(). */
	problem = $state.raw<StudioError | null>(null);

	private mode = $state<LoopMode>('off');
	/** The sections it goes over: they may be moved while it does. */
	private looped = $state.raw<{ first: string; last: string } | null>(null);
	/** What is heard in place of what is chosen. */
	audition = $state.raw<Audition | null>(null);
	/** Which preview plays, by the name its button gave it. */
	previewing = $state<string | null>(null);

	private levels: Levels = NOTHING;
	private measuredAt: unknown = null;
	/** Where the audition ends, and where the song stood before it. */
	private until: number | null = null;
	private wanted: number | null = null;
	/** Counts what is asked to be heard, or to stop: an audition that has to wait may come too late. */
	private asked = 0;
	/** Of its clips, by id, for it to be as loud as what it takes the place of. */
	private gains: Readonly<Record<string, number | undefined>> = {};

	constructor(
		doc: StudioDocument,
		setup: Setup,
		view: View,
		tunes: Tunes,
		source: SampleSource,
		sounds: SoundReader,
		options: { host?: AudioHost; destination?: (ctx: AudioContext) => AudioNode } = {}
	) {
		this.sounds = sounds;
		this.doc = doc;
		this.setup = setup;
		this.view = view;
		this.tunes = tunes;
		this.player = new Player(source, {
			...options,
			onState: (state) => {
				this.state = state;
				if (state === 'stopped') this.over();
				this.frames.wake();
			},
			onError: (e) => (this.problem = asStudioError(e))
		});
		this.preview = new Preview(options);
		this.frames = new Frames(
			() => this.player.state !== 'stopped',
			() => this.read()
		);
		doc.onChange(() => this.follow());
		view.onRun = () => {
			if (this.mode === 'section') this.setLoop('section');
		};
	}

	/** What the player says in this frame. */
	private read() {
		this.at = this.player.beat;
		this.countdown = this.player.countdown;
		this.onBeat(this.at);
		if (this.until !== null && this.player.state === 'playing' && this.at >= this.until)
			this.stop();
	}

	/** The project, or a setting of what is heard, changed. */
	follow() {
		// an effect that asks for it is not to be told of all that is looked at
		untrack(() => {
			this.player.update(this.heard());
			this.applyLoop();
			if (!this.playing) this.at = this.player.beat;
		});
	}

	/** What the player gets: the project with the audition's take and the chords. */
	private heard(): Project {
		const p = this.auditioned(this.doc.project);
		// a take by itself is heard by itself
		const alone = this.audition?.type === 'take' && this.audition.alone;
		const tunes = () => this.tunes.all.map((tune) => tune.notes);
		const all = alone ? p : withGuide(p, this.setup.values, tunes());
		return this.through.reduce((q, change) => change(q), all);
	}

	/**
	 * What is heard goes through `change` first, until the function this gives is called: other levels
	 * than the song's own, for the ears only. The project, its history and its exports don't have it.
	 * After something it reads has changed, follow() puts that into effect.
	 */
	hearThrough(change: (p: Project) => Project): () => void {
		this.through = [...this.through, change];
		this.follow();
		return () => {
			this.through = this.through.filter((other) => other !== change);
			this.follow();
		};
	}

	private auditioned(p: Project): Project {
		const { audition: a } = this;
		if (!a) return p;
		const takes = takesOf(p, a);
		if (a.type === 'song' && !takes.length) return useSong(p, a.songId, a.sectionIds);
		const next = takes.reduce(
			(q, { clip, take }) => chooseTake(q, clip.id, take.id, this.gains[clip.id]),
			p
		);
		const found = a.type === 'take' && a.alone && findTake(p, a.takeId);
		if (!found) return next;
		return {
			...next,
			tracks: next.tracks.map((t) => {
				const own = t.id === found.track.id;
				return { ...t, solo: own, mute: own ? false : t.mute };
			})
		};
	}

	// -------------------------------------------------------------------------------- where

	/** Quarter notes to the end of the song. */
	readonly beats = $derived.by(() => sectionStarts(this.doc.project).at(-1)!);
	/** Seconds from the song's start, of where it is and of its whole length. */
	readonly seconds = $derived.by(() => this.at * secondsPerBeat(this.doc.project.tempo));
	readonly duration = $derived.by(() => this.beats * secondsPerBeat(this.doc.project.tempo));
	/** The section it is in; null: there are none. */
	readonly sectionId: string | null = $derived.by(() => {
		const p = this.doc.project;
		return p.sections[sectionAt(p, this.at)]?.id ?? null;
	});
	/** Whether chords are heard instead of a band somewhere: nothing is made there yet. */
	readonly guided = $derived.by(
		() => guidedSections(this.doc.project, this.setup.values.guide).size > 0
	);
	/** Whether something was made or recorded that can be heard. */
	readonly hasSound = $derived.by(() => playsSomething(this.doc.project));

	/** The beat that is heard now, not reactive: for a canvas that draws itself (kit/frames.ts). */
	get beat(): number {
		return this.player.beat;
	}

	/**
	 * A track's level, for `read` of the kit's LevelMeter: since the last frame, the same for everybody
	 * who asks in this one. Not reactive.
	 */
	level(trackId: string): Level {
		return this.measured().tracks.get(trackId) ?? NO_LEVEL;
	}
	/** Of the whole song before the limiter: above 1 is what that has to take away. */
	get master(): Level {
		return this.measured().master;
	}
	/** dB the limiter turned the whole song down by just now. */
	get limited(): number {
		return this.measured().limited;
	}

	/** The player tells what was loudest since it was asked last: once a frame, or some would miss it. */
	private measured(): Levels {
		const frame = globalThis.document?.timeline?.currentTime ?? performance.now();
		if (frame !== this.measuredAt) {
			this.measuredAt = frame;
			this.levels = this.player.levels();
		}
		return this.levels;
	}

	// -------------------------------------------------------------------------------- playing

	/**
	 * Plays from where it stands, or from a beat. Call it from a click or a key press: the browser
	 * lets no sound out before one. Never rejects: `problem` says what went wrong.
	 */
	async play(from?: number): Promise<void> {
		if (!this.doc.project.sections.length && !playsSomething(this.doc.project)) return;
		this.stopPreview();
		this.problem = null;
		if (this.audition) {
			this.wanted = null;
			this.setAudition(null);
		}
		await this.start(from);
	}

	private async start(from?: number): Promise<void> {
		this.follow();
		try {
			await this.player.play({ from });
		} catch (e) {
			this.problem = asStudioError(e);
		}
	}

	/** Stops where it is; stopped already, it goes back to where the loop or the song begins. */
	stop() {
		this.stopPreview();
		if (this.playing) this.player.stop();
		else this.seek(this.player.range?.from ?? 0);
	}

	toggle(): Promise<void> {
		if (!this.playing) return this.play();
		this.player.stop();
		return Promise.resolve();
	}

	seek(beat: number) {
		const to = Math.max(0, beat);
		// a place outside the loop is not one to be thrown back from
		if (this.player.range && (to < this.player.range.from || to >= this.player.range.to))
			this.setLoop('off');
		this.player.seek(to);
		this.at = to;
		this.frames.wake();
	}

	seekSection(id: string) {
		const p = this.doc.project;
		const i = p.sections.findIndex((s) => s.id === id);
		if (i >= 0) this.seek(sectionStarts(p)[i]);
	}

	/** Plays from a section's first bar. */
	playSection(id: string): Promise<void> {
		this.seekSection(id);
		return this.play();
	}

	// -------------------------------------------------------------------------------- the loop

	/** section: the selected ones, else the one it is in. */
	get loop(): LoopMode {
		return this.mode;
	}

	/** The beats it goes over; null: it doesn't loop. */
	readonly loopRange: { from: number; to: number } | null = $derived.by(() => {
		if (this.mode === 'off') return null;
		if (this.mode === 'song') return this.beats ? { from: 0, to: this.beats } : null;
		const { looped } = this;
		const p = this.doc.project;
		const [a, b] = [looped?.first, looped?.last].map((id) =>
			p.sections.findIndex((s) => s.id === id)
		);
		if (a < 0 || b < 0) return null;
		const starts = sectionStarts(p);
		return { from: starts[Math.min(a, b)], to: starts[Math.max(a, b) + 1] };
	});

	setLoop(mode: LoopMode) {
		const p = this.doc.project;
		if (mode === 'section') {
			const here = p.sections[sectionAt(p, this.player.beat)];
			const ids = this.view.sectionIds;
			this.looped = ids.length
				? { first: ids[0], last: ids[ids.length - 1] }
				: here
					? { first: here.id, last: here.id }
					: null;
		}
		this.mode = mode === 'section' && !this.looped ? 'off' : mode;
		this.applyLoop();
	}

	/** Loops these sections, whatever is selected. */
	loopOver(run: Run) {
		const { sections } = this.doc.project;
		const [a, b] = [sections[run.first], sections[run.last]];
		if (!a || !b) return;
		this.looped = { first: a.id, last: b.id };
		this.mode = 'section';
		this.applyLoop();
	}

	private applyLoop() {
		const range = this.loopRange;
		// the sections it went over are gone
		if (!range && this.mode === 'section') this.mode = 'off';
		this.player.setLoop(range);
	}

	// -------------------------------------------------------------------------------- the click

	get metronome(): { on: boolean; level: number } {
		return this.setup.values.metronome;
	}

	/** Chords and a beat of the app's own: where no band plays yet, everywhere, or nowhere. */
	setGuide(guide: GuideMode) {
		this.setup.set({ guide });
		this.follow();
	}

	/** What chords are played on and in what pattern, wherever they are heard. */
	setChords(chords: Partial<StudioSettings['chords']>) {
		this.setup.set({ chords: { ...this.setup.values.chords, ...chords } });
		this.follow();
	}

	/** What the settings say, once they are read. */
	begin() {
		this.player.setMetronome(this.metronome.on, this.metronome.level);
		this.follow();
	}

	setMetronome(on: boolean, level = this.metronome.level) {
		this.setup.set({ metronome: { on, level } });
		this.player.setMetronome(on, level);
	}

	// -------------------------------------------------------------------------------- auditions

	/**
	 * Plays another take in the song in place of the one chosen, from the start of its clip to the
	 * end, or a song's takes in some sections. Nothing is changed by it. Asked for again it stops.
	 */
	async listen(a: Audition): Promise<void> {
		const same = JSON.stringify(a) === JSON.stringify(this.audition);
		// from one take to the next: back to where it stood before the first
		const back = this.wanted ?? this.player.beat;
		if (this.playing) this.player.stop();
		this.stopPreview();
		if (same) return;
		const { asked } = this;
		this.problem = null;
		const p = this.doc.project;
		const range = rangeOf(p, a);
		if (!range) return;
		const gains = await Promise.all(
			takesOf(p, a).map(
				async ({ clip, take }) =>
					[clip.id, await gainFor(this.sounds, p, clip.id, take.id)] as const
			)
		);
		// how loud it is to be was read: another one, the song or silence may be wanted by now
		if (asked !== this.asked || this.playing || this.doc.project.id !== p.id) return;
		this.gains = Object.fromEntries(gains);
		this.wanted = back;
		if (this.mode !== 'off') this.setLoop('off');
		this.setAudition(a);
		this.until = range.to;
		await this.start(range.from);
	}

	isAuditioned(id: string): boolean {
		const { audition: a } = this;
		return a !== null && (a.type === 'take' ? a.takeId === id : a.songId === id);
	}

	private setAudition(a: Audition | null) {
		this.audition = a;
		this.until = null;
		this.follow();
	}

	/** It stopped, by itself or not: what was only listened to gives way to what is chosen. */
	private over() {
		if (!this.audition) return;
		const back = this.wanted;
		this.wanted = null;
		// in a task of its own: the player is still telling that it stopped
		queueMicrotask(() => {
			if (this.playing) return;
			this.setAudition(null);
			if (back !== null) this.player.seek(back);
			this.at = this.player.beat;
		});
	}

	// -------------------------------------------------------------------------------- previews

	/** One chord, now. `name` is for `previewing`: which button is lit. */
	previewChord(chord: string, name = chord, o: ChordsOptions & { beats?: number } = {}) {
		const read = parseChord(chord);
		if (!read) return Promise.resolve();
		const [voiced] = voiceChords([chord]);
		const pitches = voiced ? [voiced.bass, ...voiced.notes] : chordPitches(read);
		// a chord goes with the song; anything longer doesn't
		return this.sound(name, (onEnd) =>
			this.preview.chord(pitches, {
				instrument: this.setup.values.chords.sound,
				beats: 2,
				...o,
				onEnd
			})
		);
	}

	/** Chords one after the other in the song's tempo. The same name again stops them. */
	previewChords(chords: readonly ChordSpan[], name: string, o: ChordsOptions = {}) {
		if (this.previewing === name) {
			this.stopPreview();
			return Promise.resolve();
		}
		const { tempo, meter } = this.doc.project;
		const voicings = voiceChords(chords.map((c) => c.chord));
		const voiced = chords.map((c, i) => ({
			beats: c.beats,
			pitches: voicings[i] ? [voicings[i].bass, ...voicings[i].notes] : []
		}));
		this.halt();
		return this.sound(name, (onEnd) =>
			this.preview.progression(voiced, {
				instrument: this.setup.values.chords.sound,
				pattern: this.setup.values.chords.pattern,
				tempo,
				meter,
				...o,
				onEnd
			})
		);
	}

	/** A line on one of the app's instruments. The same name again stops it. */
	previewNotes(notes: readonly Note[], name: string, o: NotesOptions = {}) {
		if (this.previewing === name) {
			this.stopPreview();
			return Promise.resolve();
		}
		this.halt();
		return this.sound(name, (onEnd) =>
			this.preview.notes(notes, { tempo: this.doc.project.tempo, ...o, onEnd })
		);
	}

	/** One note as it is pressed or moved, unless the song plays: then it would be in its way. */
	previewNote(pitch: number, instrument: InstrumentId = 'lead') {
		if (this.playing) return Promise.resolve();
		const note = { start: 0, length: 0.5, pitch, velocity: 0.8 };
		// a name of its own each time: the same one again would stop it
		return this.previewNotes([note], `note ${this.previews + 1}`, { instrument, tempo: 100 });
	}

	/** Quarter notes since the preview began; null: none plays. Not reactive. */
	get previewBeat(): number | null {
		return this.preview.beat;
	}

	/** What the app plays by itself stops, and a take that is still being read for isn't heard. */
	stopPreview() {
		this.asked++;
		this.preview.stop();
	}

	private halt() {
		this.asked++;
		if (this.playing) this.player.stop();
	}

	private async sound(name: string, play: (onEnd: () => void) => Promise<void>): Promise<void> {
		const mine = (this.previews += 1);
		this.previewing = name;
		const over = () => {
			// another one's button is lit by now
			if (mine === this.previews) this.previewing = null;
		};
		try {
			await play(over);
		} catch (e) {
			over();
			this.problem = asStudioError(e);
		}
	}
	private previews = 0;
}

/** The takes an audition puts in their clips one by one; none for a song of the band (useSong()). */
function takesOf(p: Project, a: Audition): { clip: Clip; take: Take }[] {
	if (a.type === 'song') return soloTakes(p, a.songId, a.sectionIds);
	const found = findTake(p, a.takeId);
	return found ? [found] : [];
}

/** The beats a take's clip or a song's sections cover. */
function rangeOf(p: Project, a: Audition): { from: number; to: number } | null {
	const starts = sectionStarts(p);
	if (a.type === 'take') {
		const clip = findTake(p, a.takeId)?.clip;
		if (!clip) return null;
		const i = p.sections.findIndex((s) => s.id === clip.sectionId);
		if (clip.sectionId !== null && i < 0) return null;
		const from = (i < 0 ? 0 : starts[i]) + clip.start;
		return { from, to: from + clip.length };
	}
	const ids = a.sectionIds;
	const own = p.sections.flatMap((s, i): Run[] =>
		!ids || ids.includes(s.id) ? [{ first: i, last: i }] : []
	);
	return own.length
		? { from: starts[own[0].first], to: starts[own[own.length - 1].last + 1] }
		: null;
}
