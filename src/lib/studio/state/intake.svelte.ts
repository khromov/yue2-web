// What comes in from outside: a voice or an instrument through the microphone, sound files and MIDI
// files. Everything is stored first and put into the project then, as one step to undo. A recording
// that can't be stored stays here, with its place in the song, until it is or the person gives it up.

import { CancelledError } from '../../yue2/cancelled';
import { encodeWav } from '../../yue2/wav';
import { NO_LEVEL, type Level } from '../audio/meters';
import { readMidi, TooManyNotesError, type MidiFile } from '../audio/midi';
import type { Peaks } from '../audio/peaks';
import { audioInputs, Recorder, type InputInfo } from '../audio/recorder';
import { recordedTake, type Gap, type Recording, type Round } from '../audio/recording';
import { sameIds } from '../make/takes';
import type { AudioHost } from '../audio/context';
import { RATE } from '../audio/sound';
import type { Run } from '../make/jobs';
import type { SoundStore } from '../make/run';
import { beatsPerBar, sectionStarts, type Project, type StemKind } from '../model';
import { decodeSound, nameOf, planarOf } from './decode';
import type { StudioDocument } from './document.svelte';
import { asStudioError, CodedError, studioError, type StudioError } from './errors';
import { placeMidi, placeRecording, placeSound, type MidiPick } from './placing';
import { jobLabel } from './landing';
import { latencyOf, withLatency } from './settings';
import type { Setup } from './setup.svelte';
import type { Transport } from './transport.svelte';

/**
 * closed: no input is open; opening: the browser asks the person; armed: it listens and keeps
 * nothing; recording; storing: what was sung is written down.
 */
export type RecordState = 'closed' | 'opening' | 'armed' | 'recording' | 'storing';

export interface RecordTarget {
	/** The track it goes to; null or absent: a new one, for recordings. */
	trackId?: string | null;
	/**
	 * Sections to record: from the first one's start to the last one's end, where it stops by itself.
	 * With the loop on it goes over them until it is stopped, a take each time.
	 */
	run?: Run | null;
	/** Or a beat to begin at, and one to end at; absent: where the song stands, until it is stopped. */
	from?: number;
	to?: number;
}

/** What came of a recording. */
export interface Recorded {
	trackId: string;
	clipIds: string[];
	takeIds: string[];
	/** It was too loud for the input, and is distorted. */
	tooLoud: boolean;
	/** Stretches the browser lost: silence. */
	gaps: Gap[];
}

/** A recording that is over, all its rounds in one sound, and where it goes. */
interface Sung {
	sound: Recording;
	/** The project as it was sung to. */
	then: Project;
	/** null: a track of its own. */
	trackId: string | null;
}

export interface IntakeParts {
	doc: StudioDocument;
	setup: Setup;
	transport: Transport;
	sounds: Pick<SoundStore, 'writeSound'>;
	host?: AudioHost;
	onValue: () => void;
}

export class Intake {
	private readonly parts: IntakeParts;
	private readonly recorder: Recorder;

	recording = $state<RecordState>('closed');
	/** What went wrong with the microphone or a file. Gone with the next try. */
	problem = $state.raw<StudioError | null>(null);
	/** Inputs to choose from; their names are known once one was allowed. */
	inputs = $state.raw<readonly InputInfo[]>([]);
	/** The one that is open. */
	input = $state.raw<InputInfo | null>(null);
	/** Seconds taken out of a recording for the way from the speakers to the microphone and back. */
	latency = $state(0);
	/** Whether that was measured here; else it is the browser's own guess, 10 to 30 ms off at times. */
	calibrated = $state(false);
	calibrating = $state(false);
	/** The last recording placed. */
	last = $state.raw<Recorded | null>(null);
	/**
	 * One that could not be stored, and why: only this page has it. stop() tries again, asFile() is
	 * the way out where that can't help, discard() gives it up. Until then nothing else is recorded.
	 */
	unstored = $state.raw<(Sung & { problem: StudioError }) | null>(null);
	/** It is tried again. */
	trying = $state(false);
	/** Files are read. */
	reading = $state(false);

	/** The track that is recorded to, of a recording under way; null: a new one. */
	onto = $state<string | null>(null);
	/** The beat it begins at. */
	private start = 0;
	/** The song has played since it was started: past the clicks. */
	private begun = false;
	/** The last one's way into the project, and why there was nothing to put there. */
	private ending: Promise<Recorded | null> = Promise.resolve(null);
	private lost: StudioError | null = null;
	/** The last file's way in, and how many are on theirs. */
	private incoming: Promise<unknown> = Promise.resolve();
	private files = 0;
	/** Date.now() when they began, while they are on their way; Infinity: they are not. */
	private readonly began = { recording: Infinity, file: Infinity };
	/** How many pages show the microphone, with a key to turn it off. */
	private pages = 0;
	/** Counts what is asked of the microphone: an answer to anything but the last is of no use. */
	private asked = 0;

	constructor(parts: IntakeParts) {
		this.parts = parts;
		this.recorder = new Recorder(parts.transport.player, {
			host: parts.host,
			onLost: () => void this.wasLost()
		});
	}

	// -------------------------------------------------------------------------------- the input

	/**
	 * Opens an input, or another: the browser asks the person the first time, so call it when they
	 * press the key for it and not before. Never rejects.
	 */
	async open(deviceId: string = this.parts.setup.values.input.deviceId): Promise<boolean> {
		if (this.isRecording) return false;
		this.problem = null;
		this.recording = 'opening';
		const asked = ++this.asked;
		const isLast = () => asked === this.asked;
		try {
			let info: InputInfo;
			try {
				info = await this.recorder.open(deviceId || undefined);
			} catch (e) {
				// the one used last is not plugged in: any will do
				if (!isLast() || !deviceId || asStudioError(e)?.code !== 'mic-missing') throw e;
				info = await this.recorder.open();
			}
			this.input = info;
			this.recording = 'armed';
			this.keepInput({ deviceId: info.deviceId });
			this.recorder.setMonitor(this.parts.setup.values.input.monitor);
			this.readLatency();
			await this.lookForInputs();
			return true;
		} catch (e) {
			// opened again, or closed, before there was an answer: that one's state counts
			if (e instanceof CancelledError || !isLast()) return false;
			this.recording = 'closed';
			this.input = null;
			this.problem = asStudioError(e);
			return false;
		}
	}

	/** The microphone is let go, its light goes out: at once, or when what it records is kept. */
	close() {
		if (this.isRecording) void this.stop().then(() => this.letGo());
		else this.letGo();
	}

	private letGo() {
		this.asked++;
		this.recorder.close();
		this.recording = 'closed';
		this.input = null;
	}

	/**
	 * A page shows the microphone, until the function it gives is called. Where no page does, none is
	 * open: also not one that is allowed only then. A recording under way goes on, as every tab shows
	 * that and can end it, and the microphone goes with it.
	 */
	show(): () => void {
		this.pages++;
		return () => {
			this.pages--;
			this.unseen();
		};
	}

	private unseen() {
		if (this.pages === 0 && !this.isRecording) this.letGo();
	}

	/** Something is recorded, or written down. */
	private get isRecording(): boolean {
		return this.recording === 'recording' || this.recording === 'storing';
	}

	async lookForInputs(): Promise<void> {
		this.inputs = await audioInputs().catch(() => []);
	}

	/** Hear oneself through the app: late, so for headphones and only who asks for it. */
	setMonitor(on: boolean) {
		this.keepInput({ monitor: on });
		this.recorder.setMonitor(on);
	}

	private keepInput(change: Partial<{ deviceId: string; monitor: boolean }>) {
		const { setup } = this.parts;
		setup.set({ input: { ...setup.values.input, ...change } });
	}

	private readLatency() {
		const measured = this.input && latencyOf(this.parts.setup.values, this.input.deviceId);
		this.recorder.measured = measured;
		this.calibrated = measured !== null;
		this.latency = this.recorder.latency;
	}

	/** Set by hand, seconds; null: the browser's guess again. Kept for this input. */
	setLatency(seconds: number | null) {
		if (!this.input) return;
		const { setup } = this.parts;
		setup.set(withLatency(setup.values, this.input.deviceId, seconds));
		this.readLatency();
	}

	/**
	 * Measures it: six short sounds from the speakers, heard by the microphone. false: they were not
	 * heard (headphones on, or too quiet), and nothing changes.
	 */
	async calibrate(): Promise<boolean> {
		if (this.recording !== 'armed' || this.calibrating) return false;
		this.problem = null;
		this.calibrating = true;
		try {
			const found = await this.recorder.calibrate();
			if (found) this.setLatency(found.latency);
			return found !== null;
		} catch (e) {
			this.problem = asStudioError(e);
			return false;
		} finally {
			this.calibrating = false;
		}
	}

	/** What comes in, since the last call: for `read` of one LevelMeter. Not reactive. */
	level(): Level {
		return this.input ? this.recorder.level() : NO_LEVEL;
	}

	/** What has come in of the recording under way: seconds, and the outline to draw. Not reactive. */
	progress(): { seconds: number; peaks: Peaks } {
		return this.recorder.progress();
	}

	// -------------------------------------------------------------------------------- recording

	/** Starts the song and records to it. Never rejects; false: it did not start. */
	async record({ trackId = null, run, from, to }: RecordTarget = {}): Promise<boolean> {
		const { doc, transport, setup } = this.parts;
		if (this.recording !== 'armed' || this.calibrating || doc.readOnly !== null) return false;
		// memory is for one of them, and the next could not be stored either
		if (this.unstored) return false;
		this.problem = null;
		const p = doc.project;
		const starts = sectionStarts(p);
		if (run && transport.loop !== 'off') transport.loopOver(run);
		const range = transport.loopRange;
		const start = run ? starts[run.first] : (range?.from ?? from ?? transport.player.beat);
		const end = range ? undefined : run ? starts[run.last + 1] : to;
		const { countIn, preRoll } = setup.values;
		transport.stopPreview();
		this.start = start;
		this.begun = false;
		this.lost = null;
		this.onto = trackId;
		this.recording = 'recording';
		this.last = null;
		// what the singer hears is another mix from here on (headphones.svelte.ts)
		transport.follow();
		try {
			await this.recorder.record({
				from: start,
				...(end !== undefined && { to: end }),
				countIn,
				// before a loop there is nothing to come in from
				preRoll: range ? 0 : Math.min(start, preRoll * beatsPerBar(p.meter))
			});
			// how late the speakers are is known once they have played
			this.readLatency();
			this.watch(end);
			return true;
		} catch (e) {
			// stopped meanwhile, that says what it is now
			if (this.recording === 'recording') {
				this.rest();
				this.parts.transport.follow();
			}
			this.problem = asStudioError(e);
			return false;
		}
	}

	/** Nothing is recorded any more: it listens on where a page shows that. */
	private rest() {
		this.recording = this.recorder.state === 'closed' ? 'closed' : 'armed';
		this.unseen();
	}

	/**
	 * The song plays on past the end of what is recorded: this ends it there. And it may be stopped by
	 * somebody else than the recorder, which would go on listening to nothing.
	 */
	private watch(end: number | undefined) {
		const { player } = this.parts.transport;
		let silent = 0;
		const timer = setInterval(() => {
			if (this.recording !== 'recording') return clearInterval(timer);
			if (player.state === 'playing') this.begun = true;
			silent = player.state === 'stopped' ? silent + 1 : 0;
			const done = end !== undefined && player.state === 'playing' && player.beat >= end;
			// for one look it is stopped between two states too
			if (!done && silent < 2) return;
			clearInterval(timer);
			void this.stop();
		}, 40);
	}

	/**
	 * Ends the recording and keeps it; the song stands where it began then. null: nothing came in, or
	 * not enough to be a take. Stopped in the clicks before it, by whoever it was, there is nothing to
	 * keep, and that is no error. Asked for twice, it is the same recording both times. One that could
	 * not be stored is tried again; null: it still can't be, and is in `unstored`.
	 */
	stop(): Promise<Recorded | null> {
		if (this.recording === 'recording') this.ending = this.end(true);
		else if (this.unstored && !this.trying) this.ending = this.again(this.unstored);
		return this.recording === 'storing' || this.trying ? this.ending : Promise.resolve(null);
	}

	/** Ends it and keeps nothing, nor one that could not be stored. */
	async discard(): Promise<void> {
		if (this.recording === 'recording') this.ending = this.end(false);
		await this.ending;
		this.unstored = null;
	}

	private async end(keep: boolean): Promise<Recorded | null> {
		const { doc, transport } = this.parts;
		const { onto: trackId } = this;
		const then = doc.project;
		const begun = this.begun || transport.player.state === 'playing';
		this.recording = 'storing';
		transport.follow();
		try {
			const sound = await this.recorder.stop();
			transport.seek(this.start);
			if (!keep) return null;
			if (sound?.rounds.length) return await this.store({ sound, then, trackId });
			if (!begun) return null;
			throw new CodedError('nothing-recorded');
		} catch (e) {
			this.problem = asStudioError(e);
			if (this.problem?.code !== 'nothing-recorded') this.lost = this.problem;
			return null;
		} finally {
			this.rest();
		}
	}

	private async again(sung: Sung): Promise<Recorded | null> {
		this.trying = true;
		this.problem = null;
		try {
			return await this.store(sung);
		} finally {
			this.trying = false;
		}
	}

	/** Into storage and into its project. Never rejects: what can't be is kept in `unstored`. */
	private async store({ sound, then, trackId }: Sung): Promise<Recorded | null> {
		const { doc, sounds, onValue } = this.parts;
		this.began.recording = Date.now();
		try {
			const { planar, channels } = planarOf(sound.channels);
			const asset = await sounds.writeSound(planar, channels);
			if (doc.project.id !== then.id) throw new CodedError('project-gone');
			let placed: Omit<Recorded, 'tooLoud' | 'gaps'> | null = null;
			// also when another tab has taken the project meanwhile: a copy can still keep it
			const ids = sameIds();
			const place = (p: Project, hold: boolean) => {
				const take = (round: Round) => recordedTake(sound, round, asset.id);
				return placeRecording(p, sound.rounds, asset, take, { trackId, then, hold, ids });
			};
			doc.land({
				label: jobLabel('record', asset.id),
				change: (p) => {
					const { project, ...where } = place(p, false);
					placed ??= where;
					return project;
				},
				// it can't be sung again: whatever is undone, it stays among the takes
				keep: (p) => place(p, true).project
			});
			doc.endStep();
			this.unstored = null;
			onValue();
			this.last = placed && {
				...(placed as Omit<Recorded, 'tooLoud' | 'gaps'>),
				tooLoud: sound.peak >= 0.999,
				gaps: sound.gaps
			};
			return this.last;
		} catch (e) {
			const problem = asStudioError(e) ?? studioError('unknown');
			this.problem = problem;
			this.unstored = { sound, then, trackId, problem };
			return null;
		} finally {
			this.began.recording = Infinity;
		}
	}

	/** The one that could not be stored as a WAV file, all of it from the first click on. */
	asFile(): Blob | null {
		if (!this.unstored) return null;
		const { planar, channels } = planarOf(this.unstored.sound.channels);
		return encodeWav(planar, channels, RATE, 'wav24');
	}

	/** The microphone was unplugged or taken back. What was sung until then is kept. */
	private async wasLost() {
		await this.stop();
		this.letGo();
		this.problem = asStudioError(new CodedError('mic-lost'));
	}

	// -------------------------------------------------------------------------------- the project

	/**
	 * What still comes in is put into the project: before that is closed. Why a recording could not
	 * be, also one from before; null: nothing is missing.
	 */
	async finish(): Promise<StudioError | null> {
		const recorded = this.isRecording;
		await this.stop();
		do {
			await this.incoming;
			// who asked for it does something with it as soon as it is read, or asks for another
			await new Promise((done) => setTimeout(done));
		} while (this.reading);
		return this.unstored?.problem ?? (recorded ? this.lost : null);
	}

	/**
	 * The project was closed: the microphone goes, and what was recorded last is another song's. One
	 * that could not be stored is given up with it: who closes it has been told (finish()).
	 */
	leave() {
		this.close();
		this.last = null;
		this.unstored = null;
	}

	/**
	 * When the oldest of what comes in now began, Date.now(); Infinity: nothing does. What was written
	 * to storage since then may be in no project yet.
	 */
	get since(): number {
		return Math.min(this.began.recording, this.began.file);
	}

	// -------------------------------------------------------------------------------- files

	/** The bar line nearest to where the song stands: files begin on one. */
	private here(at?: number): number {
		const { doc, transport } = this.parts;
		const bar = beatsPerBar(doc.project.meter);
		return Math.max(0, at ?? Math.round(transport.player.beat / bar) * bar);
	}

	/**
	 * A sound file as a clip at a beat, or at the bar where the song stands. null: `problem` says why.
	 * What it was measured to be (queue.measure) can then bring it into the song's time
	 * (edits.fitSound).
	 */
	async importSound(
		file: File,
		o: { at?: number; trackId?: string | null; kind?: StemKind } = {}
	): Promise<{ trackId: string; clipId: string; takeId: string } | null> {
		const at = this.here(o.at);
		return this.read(file, async (projectId) => {
			const { planar, channels } = await decodeSound(file);
			const asset = await this.parts.sounds.writeSound(planar, channels);
			const { doc } = this.parts;
			if (doc.project.id !== projectId) throw new CodedError('project-gone');
			let placed: Omit<ReturnType<typeof placeSound>, 'project'> | undefined;
			// as with a recording: also when another tab has taken the project meanwhile
			doc.land({
				label: jobLabel('import', asset.id),
				change: (p) => {
					const { project, ...where } = placeSound(p, asset, { ...o, at, name: nameOf(file) });
					placed ??= where;
					return project;
				}
			});
			doc.endStep();
			this.parts.onValue();
			const { trackId, clipIds, takeIds } = placed!;
			return { trackId, clipId: clipIds[0], takeId: takeIds[0] };
		});
	}

	/** What a MIDI file has, to choose from; importMidi() puts it in. */
	async readMidi(file: File): Promise<MidiFile | null> {
		return this.read(file, async () => {
			let midi: MidiFile;
			try {
				midi = await readMidi(await file.arrayBuffer());
			} catch (e) {
				const code = e instanceof TooManyNotesError ? 'too-many-notes' : 'not-midi';
				throw new CodedError(code, e instanceof Error ? e.message : String(e));
			}
			if (!midi.tracks.length) throw new CodedError('empty-midi');
			return midi;
		});
	}

	/**
	 * Tracks of a MIDI file as clips, or as the tunes of the sections they go over, bar for bar from
	 * a beat on. Its tempo and key are left to the person (edits.setTempo, edits.setKey).
	 */
	importMidi(midi: MidiFile, picks: readonly MidiPick[], at?: number): boolean {
		return this.parts.doc.edit(
			'import',
			(p) => placeMidi(p, midi.tracks, picks, this.here(at)).project
		);
	}

	/** One after the other, as they were asked for: some may be dropped while others are read. */
	private async read<T>(file: File, work: (projectId: string) => Promise<T>): Promise<T | null> {
		const { doc } = this.parts;
		if (doc.readOnly !== null) return null;
		if (!this.files++) {
			this.problem = null;
			this.reading = true;
			this.began.file = Date.now();
		}
		const { id } = doc.project;
		const reading = this.incoming.then(() => work(id));
		this.incoming = reading.catch(() => {});
		try {
			return await reading;
		} catch (e) {
			const problem = asStudioError(e);
			this.problem = problem && { ...problem, about: file.name };
			return null;
		} finally {
			if (!--this.files) {
				this.began.file = Infinity;
				this.reading = false;
			}
		}
	}
}
