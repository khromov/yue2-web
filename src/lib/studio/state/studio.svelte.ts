// The studio's state: one object for the shell and all tabs, which needs none of them. Its parts:
//
//   studio.project            the open project, plain data, another object after every edit
//   studio.edits.setTempo(…)  every edit there is, by name; studio.undo(), studio.redo()
//   studio.view               the tab, and what is selected
//   studio.transport          playing, loops, levels, chords and takes to listen to
//   studio.queue              what is made: makeSong, makeSections, makeStem, …
//   studio.setup              where it is made and with what; the settings
//   studio.intake             the microphone, sound files and MIDI files
//   studio.headphones         what is heard while recording
//   studio.reader             the words read aloud where nobody sings them yet
//   studio.tunes              what is sung in each section
//   studio.library            the projects there are
//   studio.waves              outlines of sounds to draw
//
// Nothing here touches the browser before init(), so a page can be prerendered with it: until then,
// and until `status` is 'ready', `project` is an empty one that can't be edited.
//
// Texts for all its codes (labels of steps, errors, refusals, steps of a job): texts.ts.

import { configureEngine, gpuHolder } from '../../ui/engine-client';
import { needsStretch } from '../analysis/stretch';
import { createAnalysis } from '../analysis/client';
import type { StudioAnalysis } from '../analysis/client';
import type { AudioHost } from '../audio/context';
import type { SampleSource } from '../audio/sound';
import { measureLyrics, type LyricsReport } from '../lyrics/meter';
import { wholeSong, type Run } from '../make/jobs';
import type { SoundStore } from '../make/run';
import {
	renewable,
	sectionStates,
	staleClips,
	type SectionState,
	type StaleReason
} from '../make/stale';
import { sectionStarts, type Project, type Song } from '../model';
import { createSplitter, routedSplitter, type Splitter } from '../separation/splitter';
import * as assets from '../store/assets';
import { openProject } from '../store/projects';
import { askToPersist } from '../store/storage-info';
import { comeIn, sweep, type SweepOptions } from '../store/sweep';
import { checkSections, type Problem } from '../theory/check';
import type { VoiceMaker } from '../voice/client';
import { SoundShelf } from '../voice/order';
import { FIRST_TAB, type Address } from './address';
import type { AddressBook } from './address.svelte';
import { StudioDocument } from './document.svelte';
import { looseSongs } from './edits';
import { Editing } from './editing';
import type { StudioError } from './errors';
import { Gate } from './gate';
import { Headphones } from './headphones.svelte';
import { Intake } from './intake.svelte';
import { Library } from './library.svelte';
import { Queue, type SongOptions, type StudioJob } from './queue.svelte';
import { pageFacts, type PageFacts } from './page';
import { ReadAloud } from './reader.svelte';
import { Setup } from './setup.svelte';
import { stateTexts } from './texts';
import { Transport } from './transport.svelte';
import { Tunes } from './tunes.svelte';
import { keepUnfinished, takeUnfinished, type Unfinished } from './unfinished';
import { View } from './view.svelte';
import { Waves } from './waves.svelte';

/**
 * idle: init() was not called; opening: the first project is on its way; ready: a project is open.
 */
export type StudioStatus = 'idle' | 'opening' | 'ready';

/** What can be swapped for something else, in tests. */
export interface StudioParts {
	analysis?: StudioAnalysis;
	splitter?: Splitter;
	sounds?: SoundStore;
	source?: SampleSource;
	host?: AudioHost;
	destination?: (ctx: AudioContext) => AudioNode;
	setup?: Setup;
	voice?: () => VoiceMaker;
}

/** Storage is looked through for what nothing uses this long after a project was opened, ms. */
const SWEEP_AFTER = 20_000;

export class Studio {
	status = $state<StudioStatus>('idle');
	/** The project the address named was not there: another one is shown. */
	askedForGone = $state(false);
	/** What was being made when the page was closed the last time, until somebody deals with it. */
	unfinished = $state.raw<readonly Unfinished[]>([]);

	readonly setup: Setup;
	readonly view: View;
	readonly transport: Transport;
	readonly queue: Queue;
	readonly intake: Intake;
	readonly headphones: Headphones;
	readonly reader: ReadAloud;
	readonly tunes: Tunes;
	readonly library: Library;
	readonly waves: Waves;
	readonly edits: Editing;
	/** The samples of the project's sounds, stretched where they have to be: for exports. */
	readonly source: SampleSource;

	private readonly doc = new StudioDocument();
	private readonly gate = new Gate();
	private readonly parts: StudioParts;
	private address: AddressBook | null = null;
	private persisted = false;
	private sweeping: ReturnType<typeof setTimeout> | undefined;
	private madeAnalysis: StudioAnalysis | null = null;
	private madeSplitter: Splitter | null = null;

	constructor(parts: StudioParts = {}) {
		this.parts = parts;
		const { doc, gate } = this;
		const sounds = parts.sounds ?? assets;
		const analysis = this.listener();
		const onValue = () => this.keep();
		this.source =
			parts.source ??
			assets.storedSounds((planar, channels, rate) => analysis.stretch(planar, channels, rate));
		this.setup = parts.setup ?? new Setup();
		this.view = new View(doc);
		this.edits = new Editing(doc, sounds);
		this.tunes = new Tunes(doc);
		// the lines read aloud are no sounds of the project: only the player can read them
		const shelf = new SoundShelf();
		const heard = shelf.beside(this.source);
		this.transport = new Transport(doc, this.setup, this.view, this.tunes, heard, sounds, {
			host: parts.host,
			destination: parts.destination
		});
		this.tunes.onAnother = () => this.transport.follow();
		// before the headphones, which have a level of their own for it
		this.reader = new ReadAloud({
			doc,
			setup: this.setup,
			tunes: this.tunes,
			transport: this.transport,
			shelf,
			maker: parts.voice
		});
		this.waves = new Waves(this.source, () => doc.project);
		this.queue = new Queue({
			doc,
			gate,
			setup: this.setup,
			analysis,
			splitter: () => this.splitter(),
			sounds,
			openProject,
			onValue
		});
		this.intake = new Intake({
			doc,
			setup: this.setup,
			transport: this.transport,
			sounds,
			host: parts.host,
			onValue
		});
		this.headphones = new Headphones({
			doc,
			transport: this.transport,
			intake: this.intake,
			tunes: this.tunes,
			reader: this.reader
		});
		this.library = new Library({
			doc,
			gate,
			finish: () => this.intake.finish(),
			onLeave: (p) => {
				this.queue.leaves(p);
				if (this.transport.playing) this.transport.stop();
				this.intake.leave();
				this.headphones.clear();
				this.reader.leave();
			},
			onOpen: (p) => this.opened(p),
			onDelete: (id) => this.queue.forget(id),
			copyName: (name) => stateTexts.t('copyOf', { name: name || stateTexts.t('untitled') }),
			fileName: (name) => name || stateTexts.t('untitled')
		});
		this.view.onTab = () => this.writeAddress(false);
	}

	/**
	 * Both are made when first used, as they start workers and must know whether this is a ?mock visit;
	 * what is handed around until then only passes the calls on.
	 */
	private listener(): StudioAnalysis {
		const real = () =>
			(this.madeAnalysis ??=
				this.parts.analysis ??
				createAnalysis({ mock: this.setup.mock, server: () => this.setup.hearsAt }));
		return {
			fit: (...a) => real().fit(...a),
			applyFit: (...a) => real().applyFit(...a),
			stretch: (...a) => real().stretch(...a),
			hear: (...a) => real().hear(...a),
			tempo: (...a) => real().tempo(...a),
			key: (...a) => real().key(...a),
			release: async () => this.madeAnalysis?.release()
		};
	}

	private splitter(): Splitter {
		return (this.madeSplitter ??=
			this.parts.splitter ??
			routedSplitter(
				() => createSplitter({ mock: this.setup.mock }),
				() => this.setup.serverSplitter
			));
	}

	// -------------------------------------------------------------------------------- life

	/**
	 * Starts it, in the browser, once; again it does nothing. The settings are read before the first
	 * await. Resolves when a project is open. Never rejects.
	 */
	async init(): Promise<void> {
		if (this.status !== 'idle') return;
		const facts = pageFacts(import.meta.env.VITE_REMOTE_SERVER);
		configureEngine(facts.paced);
		const { keepAddress } = await this.begin(facts, () => import('./address.svelte'));
		this.address = keepAddress((a) => this.addressChanged(a));
		this.unfinished = takeUnfinished();
		await this.openFirst(this.address.read());
		this.setup.watchServer();
		addEventListener('pagehide', (e: PageTransitionEvent) => {
			void this.doc.save();
			// one kept for the back button comes back to its jobs
			if (e.persisted) return;
			keepUnfinished(this.queue.jobs);
			this.setup.leave();
		});
		addEventListener('visibilitychange', () => {
			if (document.hidden) void this.doc.save();
		});
		addEventListener('beforeunload', (e) => {
			if (this.wouldLose) e.preventDefault();
		});
	}

	/** init() without the page: for tests, with their own facts. */
	async start(facts: PageFacts, address: Address = { tab: null, project: null }): Promise<void> {
		await this.begin(facts, async () => {});
		await this.openFirst(address);
	}

	private begin<T>(facts: PageFacts, then: () => Promise<T>): Promise<T> {
		this.status = 'opening';
		this.setup.start(facts);
		this.transport.begin();
		this.reader.begin();
		void comeIn();
		return then();
	}

	private async openFirst({ tab, project }: Address) {
		this.view.tab = tab ?? FIRST_TAB;
		this.askedForGone = !(await this.library.openFirst(project));
		this.status = 'ready';
	}

	/** Closing the page now would stop a job, or lose an edit or a recording. */
	get wouldLose(): boolean {
		const { recording, unstored } = this.intake;
		const sung = recording === 'recording' || recording === 'storing' || unstored !== null;
		return this.queue.busy || this.doc.isUnsaved || sung;
	}

	private opened(p: Project) {
		this.view.clear();
		this.waves.clear();
		this.transport.seek(0);
		this.writeAddress(true);
		clearTimeout(this.sweeping);
		this.sweeping = setTimeout(() => void this.tidy(), SWEEP_AFTER);
		// what stands on another tempo than its own is stretched before anybody presses play
		void this.prepareSounds(p);
	}

	private async prepareSounds(p: Project) {
		const wanted = p.tracks
			.flatMap((t) => t.clips)
			.flatMap((c) => c.takes.filter((t) => t.id === c.active))
			.filter((t) => t.assetId !== null && t.fit !== null && needsStretch(t.fit));
		for (const { assetId, fit } of wanted) {
			if (this.doc.project.id !== p.id) return;
			await Promise.resolve(this.source.read(assetId!, 0, 1, fit!.rate)).catch(() => {});
		}
	}

	private writeAddress(replace: boolean) {
		this.address?.write({ tab: this.view.tab, project: this.doc.project.id || null }, replace);
	}

	private addressChanged({ tab, project }: Address) {
		if (this.status !== 'ready') return;
		if (!project) {
			// come back from another page of the app: as it was left
			if (tab) this.view.tab = tab;
			this.writeAddress(true);
			return;
		}
		this.view.tab = tab ?? FIRST_TAB;
		if (project === this.doc.project.id) return;
		// the address says what is shown, also when that stays the same
		void this.library.open(project).then((opened) => opened || this.writeAddress(true));
	}

	/** The first thing worth keeping was made: ask the browser not to clear it. */
	private keep() {
		if (this.persisted) return;
		this.persisted = true;
		// Firefox answers once the person does: nothing waits for it
		void askToPersist();
	}

	/**
	 * Deletes the sounds no project, no step of the undo and no job uses, also those just made: for the
	 * person who wants the room, after something was deleted. Bytes freed.
	 */
	async sweep(): Promise<number> {
		// the stretched versions that stay are those the stored project plays
		await this.doc.save();
		return this.tidy({ minAge: 0 });
	}

	/** The same by itself, some time after a project was opened: what is new may wait for the next. */
	private async tidy(o?: SweepOptions): Promise<number> {
		const { doc, intake, queue } = this;
		if (doc.saving === 'never') return 0;
		const since = () => Math.min(queue.since, intake.since);
		const inUse = () => [...doc.steps(), ...queue.needs];
		const { bytes } = await sweep(inUse, { ...o, since }).catch(() => ({ bytes: 0 }));
		return bytes;
	}

	// -------------------------------------------------------------------------------- the project

	get project(): Project {
		return this.doc.project;
	}

	get ready(): boolean {
		return this.status === 'ready';
	}

	/** Why it can't be edited; null: it can. 'busy' and 'lost': another tab has it (takeOver()). */
	get readOnly() {
		return this.doc.readOnly;
	}
	get canEdit(): boolean {
		return this.doc.readOnly === null;
	}

	/** saved, waiting, saving, failed (`saveProblem` says why), or never. */
	get saving() {
		return this.doc.saving;
	}
	get saveProblem(): StudioError | null {
		return this.doc.problem;
	}
	get savedAt(): number {
		return this.doc.savedAt;
	}
	/** Stores it now: "Try again" where saving failed. */
	save(): Promise<void> {
		return this.doc.save();
	}

	/** Places of the project that could not be read when it was opened, and ids of sounds that are gone. */
	get found() {
		return this.doc.opened;
	}

	/**
	 * An edit of the project that `edits` has no name for: `change` gives another project and never
	 * changes the one it gets. Edits of one `thing` in quick succession are one step.
	 */
	edit(label: string, change: (p: Project) => Project, thing?: string): boolean {
		return this.doc.edit(label, change, thing);
	}
	undo(): boolean {
		return this.doc.undo();
	}
	redo(): boolean {
		return this.doc.redo();
	}
	/**
	 * The project as it last had these sections, now that all of them are deleted; null: one is there, or
	 * the steps to undo don't reach so far back. What a job made for them is in it.
	 */
	lastWith(sectionIds: readonly string[]): Project | null {
		const has = ({ sections }: Project) => sections.some((s) => sectionIds.includes(s.id));
		return has(this.project) ? null : (this.doc.steps().findLast(has) ?? null);
	}

	/** Labels of what they would undo or redo (labelText() has the words); null: nothing. */
	get undoLabel(): string | null {
		return this.doc.undoLabel;
	}
	get redoLabel(): string | null {
		return this.doc.redoLabel;
	}

	// -------------------------------------------------------------------------------- worked out

	// each only from what it depends on: a fader that moves measures no lyrics
	private readonly sections = $derived(this.doc.project.sections);
	private readonly meter = $derived(this.doc.project.meter);
	private readonly tempo = $derived(this.doc.project.tempo);
	private readonly style = $derived(this.doc.project.style);
	private readonly key = $derived(this.doc.project.key);

	/** Where each section starts, in quarter notes, and where the last one ends. */
	readonly starts: readonly number[] = $derived(
		sectionStarts({ sections: this.sections, meter: this.meter })
	);

	/** Syllables of every line, against each other and against the bars. */
	readonly lyrics: LyricsReport = $derived(
		measureLyrics({
			sections: this.sections,
			meter: this.meter,
			tempo: this.tempo,
			style: this.style
		})
	);

	/** What of the chords and tunes can't be written as they are. */
	readonly scoreProblems: readonly Problem[] = $derived(
		checkSections({
			sections: this.sections,
			meter: this.meter,
			tempo: this.tempo,
			key: this.key
		})
	);

	/** For each section, in order: silent, open at its end, or out of date and in what. */
	readonly sectionStates: readonly SectionState[] = $derived(sectionStates(this.doc.project));
	private readonly stale: Readonly<Record<string, readonly StaleReason[]>> = $derived(
		Object.fromEntries(staleClips(this.doc.project).map((s) => [s.clipId, s.reasons]))
	);

	/** What has changed for what a clip plays; none: it is up to date, or nobody made it for this. */
	staleReasons(clipId: string): readonly StaleReason[] {
		return this.stale[clipId] ?? [];
	}

	/** Sections that are silent or out of date: what "Make what changed" is for. As runs, in order. */
	readonly pending: readonly Run[] = $derived.by(() => {
		const runs: Run[] = [];
		this.sectionStates.forEach((s, i) => {
			if (!s.silent && !s.open && !s.reasons.length) return;
			const last = runs.at(-1);
			if (last && last.last === i - 1) last.last = i;
			else runs.push({ first: i, last: i });
		});
		return runs;
	});

	/**
	 * One job for each of them, or the whole song where no song is there to put them into. The jobs;
	 * none: nothing has changed, or queue.whyNot() says why it can't be.
	 */
	makePending(o: SongOptions = {}): StudioJob[] {
		const { queue, pending, doc } = this;
		if (!pending.length) return [];
		const { sections, songs } = doc.project;
		// what a new take of the band leaves as it is would be asked for again and again
		const runs = renewable(doc.project, pending);
		const all = runs.some((r) => r.last - r.first === sections.length - 1);
		const jobs =
			all || !songs.some((s) => s.kind === 'band')
				? [queue.makeSong(o)]
				: runs.map((run) => queue.makeSections(run, o));
		return jobs.filter((job) => job !== null);
	}

	/** Those of the open project that were being made when the page was closed. */
	readonly stopped: readonly Unfinished[] = $derived(
		this.unfinished.filter((j) => j.projectId === this.doc.project.id)
	);

	/** Asks for them again, or only puts them away; what can't be made any more is left out. */
	dealWithStopped(again: boolean) {
		const { stopped } = this;
		this.unfinished = this.unfinished.filter((j) => !stopped.includes(j));
		if (again) for (const { order } of stopped) this.queue.add(order);
	}

	/** Songs the model made of which no take is left, or that were never split: they take up room. */
	readonly looseSongs: readonly Song[] = $derived(looseSongs(this.doc.project));

	/** Gives the GPU's memory back, the models' and the splitter's; what is made next loads them again. */
	async freeGpu(): Promise<void> {
		if (this.queue.busy) return;
		await Promise.allSettled([this.setup.engine().release(), this.madeSplitter?.release()]);
	}

	/** What the keys for making are about: the sections selected, else the whole song. */
	readonly target: Run = $derived.by(() => this.view.run ?? wholeSong(this.doc.project));

	/** Who has this device's GPU now, also when it is the quick song's page. */
	get gpu() {
		return gpuHolder();
	}
}

export const studio = new Studio();
