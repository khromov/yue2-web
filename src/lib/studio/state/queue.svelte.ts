// Everything that is made or listened to: one job at a time on the GPU, one that listens beside it,
// and the others in line. A job belongs to the project it was asked in: what it makes lands there,
// also when another one is open by then, and that it is heard is one step to undo, however much was
// edited meanwhile.

import { takeGpu, waitsForGpu } from '../../ui/engine-client';
import { keepAwake } from '../../ui/wake-lock';
import { CancelledError } from '../../yue2/cancelled';
import type { StudioAnalysis } from '../analysis/client';
import { runOf, type Run } from '../make/jobs';
import { cutBy, planRedo } from '../make/redo';
import type { SoundStore } from '../make/run';
import type { TuneChoice } from '../make/tunes';
import { newId, type Fit, type Project, type StemKind, type Strength } from '../model';
import type { SplitterId } from '../separation/catalog';
import type { Splitter } from '../separation/splitter';
import { ReadOnlyError } from '../store/errors';
import type { openProject } from '../store/projects';
import type { StudioDocument } from './document.svelte';
import { idsOf } from './runs';
import { asStudioError, CodedError, type StudioError } from './errors';
import type { Gate } from './gate';
import { jobLabel } from './landing';
import {
	laneOf,
	refusalOf,
	type JobKind,
	type Lane,
	type Order,
	type Refusal,
	type StemNotes,
	type Use
} from './orders';
import {
	currentStep,
	failedProgress,
	finishedProgress,
	progressed,
	startProgress,
	type JobProgress,
	type Step,
	type StepId
} from './progress';
import {
	carryOut,
	newTry,
	newWork,
	Refused,
	type Bench,
	type Found,
	type Measured,
	type NotInPlace,
	type Work
} from './recipes';
import { seedsFor } from './settings';
import type { Setup } from './setup.svelte';

export type JobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';

const STEPS: Record<JobKind, readonly StepId[]> = {
	song: ['write', 'paint', 'align', 'split'],
	sections: ['write', 'paint', 'align', 'split'],
	stem: ['write', 'paint', 'align', 'split'],
	split: ['split'],
	notes: ['listen'],
	measure: ['listen']
};

export class StudioJob {
	readonly id = newId();
	readonly order: Order;
	readonly kind: JobKind;
	readonly projectId: string;
	readonly projectName: string;
	/** Ids of the sections it is for, as they were when it was asked for. */
	readonly sectionIds: readonly string[];
	readonly trackId: string | null;
	/** When it was asked for, on the clock of the project's steps (StudioDocument.mark()). */
	asked: number;
	/** The instrument, of a stem made alone. */
	readonly stem: StemKind | null;
	readonly takes: number;

	status = $state<JobStatus>('waiting');
	progress = $state.raw<JobProgress>(startProgress([]));
	/** Why it failed. */
	error = $state.raw<StudioError | null>(null);
	/** Or why it could not be done any more when its turn came. */
	refusal = $state<Refusal | null>(null);
	/** Set when a section could not be made again in its song and was made by itself: why. */
	notInPlace = $state.raw<readonly NotInPlace[] | null>(null);
	/** Songs it made, the first take's first. Their takes are found by origin.songId. */
	songIds = $state.raw<readonly string[]>([]);
	/** What a `measure` found, and how many notes a `notes`. */
	measured = $state.raw<Measured | null>(null);
	notesFound = $state<number | null>(null);
	/** Date.now(); 0: not yet. */
	startedAt = $state(0);
	endedAt = $state(0);

	/** The step it is in, or failed at. */
	readonly step: Step | null = $derived(currentStep(this.progress));
	readonly active = $derived(this.status === 'waiting' || this.status === 'running');

	/** For the queue. */
	work: Work = newWork();
	/** Addresses of the files it had to wait for, over all its tries. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing is drawn from it
	readonly awaited = new Set<string>();
	abort = new AbortController();

	constructor(order: Order, p: Project, asked: number) {
		this.order = order;
		this.asked = asked;
		this.kind = order.kind;
		this.projectId = p.id;
		this.projectName = p.name;
		this.takes = 'takes' in order ? order.takes : 1;
		this.stem = order.kind === 'stem' ? order.stem : null;
		const { sectionIds, trackId } = placeOfOrder(order, p);
		this.sectionIds = sectionIds;
		this.trackId = trackId;
		this.begin();
	}

	get lane(): Lane {
		return laneOf(this.kind);
	}

	begin() {
		this.progress = startProgress(STEPS[this.kind], this.takes);
		this.error = null;
		this.refusal = null;
	}
}

function placeOfOrder(order: Order, p: Project): { sectionIds: string[]; trackId: string | null } {
	const all = p.sections.map((s) => s.id);
	switch (order.kind) {
		case 'song':
			return { sectionIds: all, trackId: null };
		case 'sections':
		case 'stem':
			return {
				sectionIds: idsOf(p, runOf(p, order.first, order.last)),
				trackId: order.kind === 'stem' ? order.trackId : null
			};
		case 'split': {
			const song = p.songs.find((s) => s.id === order.songId);
			const own = new Set(song?.sections.map((s) => s.id));
			return { sectionIds: all.filter((id) => own.has(id)), trackId: null };
		}
		default: {
			for (const t of p.tracks)
				for (const c of t.clips)
					if (c.takes.some((take) => take.id === order.takeId))
						return { sectionIds: c.sectionId ? [c.sectionId] : [], trackId: t.id };
			return { sectionIds: [], trackId: null };
		}
	}
}

/** Whether one job makes what another was to make: the same thing, in the same sections at least. */
export function covers(job: StudioJob, other: StudioJob): boolean {
	if (job.projectId !== other.projectId) return false;
	const [a, b] = [job.order, other.order];
	if ('takeId' in a || 'takeId' in b)
		return a.kind === b.kind && 'takeId' in a && 'takeId' in b && a.takeId === b.takeId;
	if (a.kind === 'split' || b.kind === 'split')
		return a.kind === 'split' && b.kind === 'split' && a.songId === b.songId;
	return (
		job.stem === other.stem &&
		job.trackId === other.trackId &&
		other.sectionIds.every((id) => job.sectionIds.includes(id))
	);
}

/** What the jobs need of the rest of the studio. */
export interface QueueParts {
	doc: StudioDocument;
	setup: Setup;
	gate: Gate;
	analysis: StudioAnalysis;
	splitter: () => Splitter;
	sounds: SoundStore;
	openProject: typeof openProject;
	/** Something was made that is worth keeping. */
	onValue: () => void;
}

/** Jobs that are over and stay in the list until they are dismissed; the oldest go first. */
const KEPT = 12;

export interface SongOptions {
	/** Else as many as the settings say. */
	takes?: number;
	use?: Use;
	/** What is sung where nobody wrote a tune: a new one for each take unless told. */
	tune?: TuneChoice;
}

export interface SectionsOptions extends SongOptions {
	/** For this once; null: the sections' own. */
	strength?: Strength | null;
}

export interface StemOptions {
	/** The kind of a stem that has no track yet; else the track's own. */
	stem?: StemKind;
	/** The words for the model, else the track's. */
	style?: string;
	takes?: number;
	notes?: StemNotes;
	clean?: boolean;
	use?: Use;
}

export class Queue {
	/** Those under way and in line first asked first, and those that are over until dismissed. */
	jobs = $state.raw<readonly StudioJob[]>([]);
	/** The last one that came to an end, for news of it. */
	ended = $state.raw<StudioJob | null>(null);

	/** The one on the GPU. */
	readonly running: StudioJob | null = $derived(
		this.jobs.find((j) => j.status === 'running' && j.lane === 'gpu') ?? null
	);
	/** The one that listens to a recording or a file: it needs no GPU and goes on beside it. */
	readonly listening: StudioJob | null = $derived(
		this.jobs.find((j) => j.status === 'running' && j.lane === 'ear') ?? null
	);
	readonly waiting: readonly StudioJob[] = $derived(
		this.jobs.filter((j) => j.status === 'waiting')
	);
	readonly failed: readonly StudioJob[] = $derived(this.jobs.filter((j) => j.status === 'failed'));
	/** Something is made or waits to be. */
	readonly busy = $derived(this.jobs.some((j) => j.active));

	/** What files and recordings were measured to be, by the sound's id; only of this visit. */
	measured = $state.raw<Readonly<Record<string, Measured>>>({});

	private readonly parts: QueueParts;
	private readonly current: Record<Lane, StudioJob | null> = { gpu: null, ear: null };
	/** Projects that were closed with jobs of theirs still to do. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing is drawn from it
	private readonly left = new Map<string, Project>();
	private splitterUsed = false;

	constructor(parts: QueueParts) {
		this.parts = parts;
	}

	/** The next job waits for the quick song's page, which has the GPU. */
	get heldByQuickSong(): boolean {
		return waitsForGpu('studio');
	}

	/** Its place in line: 0 is next, or under way. */
	placeOf(job: StudioJob): number {
		const before = this.jobs.filter((j) => j.active && j.lane === job.lane);
		return Math.max(0, before.indexOf(job) - (before[0]?.status === 'running' ? 1 : 0));
	}

	/** A job of the open project under way or waiting that will put something there. */
	jobFor(place: { sectionId?: string; trackId?: string; takeId?: string }): StudioJob | null {
		const { sectionId, trackId, takeId } = place;
		const id = this.parts.doc.project.id;
		return (
			this.jobs.find((j) => {
				if (!j.active || j.projectId !== id) return false;
				if (takeId !== undefined) return 'takeId' in j.order && j.order.takeId === takeId;
				if ('takeId' in j.order) return false;
				if (sectionId !== undefined && !j.sectionIds.includes(sectionId)) return false;
				// the band is on every track but those of one's own
				return trackId === undefined || j.trackId === trackId || (!j.trackId && !j.stem);
			}) ?? null
		);
	}

	// -------------------------------------------------------------------------------- asking

	/** Why an order can't be taken now; null: it can. For a key that is off and says why. */
	whyNot(order: Order): Refusal | null {
		const { doc, setup } = this.parts;
		if (!doc.isOpen) return 'opening';
		if (doc.saving === 'never') return 'no-storage';
		if (doc.readOnly !== null) return 'read-only';
		const needsGpu = laneOf(order.kind) === 'gpu';
		if (needsGpu && order.kind !== 'split' && setup.refusal) return setup.refusal;
		if (order.kind === 'split' && !setup.canSplit) return 'no-webgpu';
		if (order.kind === 'split' && setup.splitsThere && setup.serverUp === false)
			return 'server-down';
		return refusalOf(doc.project, order, setup.longest);
	}

	songOrder({ takes, use = 'auto', tune = 'new' }: SongOptions = {}): Order {
		return { kind: 'song', takes: takes ?? this.parts.setup.values.takes.song, use, tune };
	}

	/** null: the run isn't one of the project's. */
	sectionsOrder(run: Run, o: SectionsOptions = {}): Order | null {
		const { sections } = this.parts.doc.project;
		const [first, last] = [sections[run.first], sections[run.last]];
		if (!first || !last) return null;
		return {
			kind: 'sections',
			first: first.id,
			last: last.id,
			takes: o.takes ?? this.parts.setup.values.takes.sections,
			strength: o.strength ?? null,
			use: o.use ?? 'auto',
			tune: o.tune ?? 'new'
		};
	}

	stemOrder(trackId: string | null, run: Run, o: StemOptions = {}): Order | null {
		const p = this.parts.doc.project;
		const { takes, clean } = this.parts.setup.values;
		const [first, last] = [p.sections[run.first], p.sections[run.last]];
		const track = p.tracks.find((t) => t.id === trackId);
		const stem = track?.kind ?? o.stem;
		if (!first || !last || !stem) return null;
		return {
			kind: 'stem',
			trackId: track?.id ?? null,
			stem,
			style: o.style ?? null,
			first: first.id,
			last: last.id,
			takes: o.takes ?? takes.stem,
			notes: o.notes ?? { from: 'chords' },
			clean: o.clean ?? clean,
			use: o.use ?? 'auto'
		};
	}

	/** The whole band, all sections. */
	makeSong(o?: SongOptions): StudioJob | null {
		return this.add(this.songOrder(o));
	}

	/**
	 * Sections again: in the song they are in where that goes, so that what is beside them stays as it
	 * is; else as a short song of their own, and `job.notInPlace` says why.
	 */
	makeSections(run: Run, o?: SectionsOptions): StudioJob | null {
		const order = this.sectionsOrder(run, o);
		return order && this.add(order);
	}

	/** What makeSections() would do now: null in place, else why not. */
	whyNotInPlace(run: Run): readonly NotInPlace[] | null {
		const answer = planRedo(this.parts.doc.project, run);
		return 'plan' in answer ? null : answer.problems;
	}

	/**
	 * Where the beats are taken to be that a run would be cut by, in the song it would be made again in;
	 * null: in none. Below a `confidence` of 0.4 that is a guess, and worth a question before
	 * (edits.correctFit).
	 */
	fitFor(run: Run): Fit | null {
		const { project } = this.parts.doc;
		const answer = planRedo(project, run);
		return 'plan' in answer ? cutBy(answer.plan, project.meter) : null;
	}

	/** One instrument or voice alone; without a track on the first of its kind, or a new one. */
	makeStem(trackId: string | null, run: Run, o?: StemOptions): StudioJob | null {
		const order = this.stemOrder(trackId, run, o);
		return order && this.add(order);
	}

	/** A song into stems, again with another splitter or for the first time. */
	splitAgain(songId: string, splitter?: SplitterId): StudioJob | null {
		return this.add({ kind: 'split', songId, splitter });
	}

	/** The notes in what a take plays, into Take.notes. */
	findNotes(takeId: string): StudioJob | null {
		return this.add({ kind: 'notes', takeId });
	}

	/** Tempo, first beat and key of a take's sound: `job.measured`, and `measured` by its sound. */
	measure(takeId: string): StudioJob | null {
		return this.add({ kind: 'measure', takeId });
	}

	/** null: whyNot() has the reason. */
	add(order: Order): StudioJob | null {
		if (this.whyNot(order) !== null) return null;
		const { doc } = this.parts;
		const job = new StudioJob(order, doc.project, doc.mark());
		this.jobs = [...this.jobs, job];
		this.pump(job.lane);
		return job;
	}

	// -------------------------------------------------------------------------------- a job

	/** Stops one that is under way, takes one out of the line. What it made already stays. */
	cancel(id: string) {
		const job = this.jobs.find((j) => j.id === id);
		if (!job?.active) return;
		job.abort.abort();
		if (this.current[job.lane] !== job) {
			job.status = 'cancelled';
			this.dismiss(id);
		}
	}

	/** One that failed or was stopped goes to the end of the line, and on from what it has made. */
	retry(id: string) {
		const job = this.jobs.find((j) => j.id === id);
		if (!job || job.active) return;
		job.abort = new AbortController();
		job.work = newTry(job.work);
		job.asked = this.parts.doc.mark();
		job.begin();
		job.status = 'waiting';
		this.jobs = [...this.jobs.filter((j) => j !== job), job];
		this.pump(job.lane);
	}

	/** One that is over leaves the list. */
	dismiss(id: string) {
		this.jobs = this.jobs.filter((j) => j.id !== id || j.active);
		if (this.ended?.id === id) this.ended = null;
	}

	/** Those in line leave it; what is under way goes on. */
	cancelWaiting() {
		for (const job of this.waiting) this.cancel(job.id);
	}

	dismissAll() {
		this.jobs = this.jobs.filter((j) => j.active);
		this.ended = null;
	}

	/** A project was deleted: its jobs end, and nothing is kept for them. */
	forget(projectId: string) {
		for (const job of this.jobs) {
			if (job.projectId !== projectId) continue;
			this.cancel(job.id);
			job.work = newWork();
			this.dismiss(job.id);
		}
		this.left.delete(projectId);
	}

	/** The open project is being closed: its jobs go on with it as it is now. */
	leaves(p: Project) {
		if (this.jobs.some((j) => j.active && j.projectId === p.id)) this.left.set(p.id, p);
	}

	/**
	 * For the sweep, whatever names sounds that jobs need and that may be in no stored project: what
	 * they have made so far, also for trying again, and the closed projects they go by.
	 */
	get needs(): unknown[] {
		const works = this.jobs.filter((j) => j.status !== 'done').map((j) => j.work);
		return [...this.left.values(), ...works];
	}

	/** When the oldest of those under way began, Date.now(); Infinity: none is. */
	get since(): number {
		return Math.min(...this.jobs.filter((j) => j.status === 'running').map((j) => j.startedAt));
	}

	// -------------------------------------------------------------------------------- at work

	private pump(lane: Lane) {
		if (this.current[lane]) return;
		const job = this.jobs.find((j) => j.status === 'waiting' && j.lane === lane);
		if (!job) return void this.rest(lane);
		this.current[lane] = job;
		void this.run(job).finally(() => {
			this.current[lane] = null;
			this.pump(lane);
		});
	}

	/**
	 * Nothing to do: the splitter's gigabytes go back, and the listening tools with the last sound they
	 * heard. The music's model stays, as it takes longest to load.
	 */
	private async rest(lane: Lane) {
		if (!this.busy) await this.parts.analysis.release();
		if (lane !== 'gpu' || !this.splitterUsed) return;
		this.splitterUsed = false;
		await this.parts.splitter().release();
	}

	private async run(job: StudioJob): Promise<void> {
		const { signal } = job.abort;
		let giveBack = () => {};
		let sleep = () => {};
		try {
			if (job.lane === 'gpu') {
				giveBack = await takeGpu('studio', signal);
				sleep = keepAwake();
			}
			if (signal.aborted) throw new CancelledError();
			job.status = 'running';
			job.startedAt = Date.now();
			await this.lookUp(job);
			await carryOut(job.order, await this.bench(job), job.work);
			// it was stopped with its last breath: what it made is there all the same
			job.progress = finishedProgress(job.progress);
			job.status = 'done';
			// what didn't work before has worked now
			this.jobs = this.jobs.filter((j) => j.status !== 'failed' || !covers(job, j));
		} catch (e) {
			this.fail(job, e);
		} finally {
			sleep();
			giveBack();
			job.endedAt = Date.now();
			this.ended = job;
			this.tidy();
			void this.parts.setup.lookForDownloads();
		}
	}

	private fail(job: StudioJob, e: unknown) {
		if (e instanceof CancelledError || job.abort.signal.aborted) {
			job.status = 'cancelled';
			return;
		}
		job.progress = failedProgress(job.progress);
		if (e instanceof Refused) job.refusal = e.refusal;
		else {
			job.error = asStudioError(e);
			// what has a name of its own is no fault of the program
			if (!(e instanceof CodedError)) console.error(e);
		}
		job.status = 'failed';
	}

	private tidy() {
		const over = this.jobs.filter((j) => !j.active && j.status !== 'failed');
		const old = over.slice(0, Math.max(0, over.length - KEPT));
		if (old.length) this.jobs = this.jobs.filter((j) => !old.includes(j));
		for (const id of this.left.keys())
			if (!this.jobs.some((j) => j.active && j.projectId === id)) this.left.delete(id);
	}

	private async bench(job: StudioJob): Promise<Bench> {
		const { setup, analysis, splitter, sounds } = this.parts;
		let selection = setup.selection;
		// one that was away may be back; and it says what it does besides songs
		if (setup.place === 'server') await setup.askServer();
		if (job.kind === 'split' && setup.splitsThere && setup.serverUp === false)
			throw new Refused('server-down');
		if (job.kind !== 'split' && job.lane === 'gpu') {
			if (setup.refusal) throw new Refused(setup.refusal);
			const own = await setup.engine().resolve(selection);
			if (!own) throw new Refused(setup.place === 'server' ? 'server-no-model' : 'no-webgpu');
			selection = own;
		}
		if (job.lane === 'gpu') {
			this.splitterUsed = true;
			// a server on this machine has the same memory; in the browser make() sees to it itself
			if (setup.place === 'server' && job.kind !== 'split') await splitter().release();
		}
		return {
			tools: {
				engine: setup.engine(),
				analysis,
				splitter: splitter(),
				splitModel: setup.splitter,
				sounds
			},
			analysis,
			selection,
			suits: (s) => setup.suits(s),
			base: setup.base,
			seeds: (takes) => seedsFor(setup.values, takes),
			canSplit: setup.canSplit,
			strongTags: setup.strongTags,
			bring: (making) =>
				setup.bring(
					making,
					job.awaited,
					(progress) => (job.progress = progressed(job.progress, { type: 'fetch', progress })),
					job.abort.signal
				),
			project: () => this.projectOf(job),
			land: (change, how) =>
				this.into(job, change, (doc) => {
					const label = jobLabel(`made.${job.kind}`, job.id);
					doc.land({ label, change, asked: job.asked, ...how });
				}),
			landQuietly: (change) => this.into(job, change, (doc) => doc.landQuietly(change)),
			tell: (e) => (job.progress = progressed(job.progress, e)),
			found: (f) => this.found(job, f),
			signal: job.abort.signal
		};
	}

	/** One tried again after its project was closed goes by that as it is stored. */
	private async lookUp({ projectId }: StudioJob): Promise<void> {
		const { doc, gate, openProject } = this.parts;
		const isKnown = () => doc.project.id === projectId || this.left.has(projectId);
		if (isKnown()) return;
		await gate.run(async () => {
			// opened again while this waited
			if (isKnown()) return;
			const handle = await openProject(projectId);
			if (!handle) throw new CodedError('project-gone');
			const { access } = handle;
			await handle.close();
			// what it makes could not be put there: better said now than when it is made
			if (access !== 'write') throw new ReadOnlyError(access);
			this.left.set(projectId, handle.project);
		});
	}

	private projectOf(job: StudioJob): Project {
		const { doc } = this.parts;
		const p = doc.project.id === job.projectId ? doc.project : this.left.get(job.projectId);
		if (!p) throw new CodedError('project-gone');
		return p;
	}

	private async into(
		job: StudioJob,
		change: (p: Project) => Project,
		here: (doc: StudioDocument) => void
	): Promise<void> {
		const { doc, gate, openProject } = this.parts;
		const isHere = () => doc.project.id === job.projectId;
		if (isHere()) here(doc);
		else
			await gate.run(async () => {
				// opened again while this waited
				if (isHere()) return here(doc);
				const handle = await openProject(job.projectId);
				if (!handle) throw new CodedError('project-gone');
				try {
					if (handle.access !== 'write') throw new ReadOnlyError(handle.access);
					const next = change(handle.project);
					await handle.save(next);
					this.left.set(job.projectId, next);
				} finally {
					await handle.close();
				}
			});
		this.parts.onValue();
	}

	private found(job: StudioJob, f: Found) {
		switch (f.type) {
			case 'song':
				if (!job.songIds.includes(f.songId)) job.songIds = [...job.songIds, f.songId];
				break;
			case 'not-in-place':
				job.notInPlace = f.problems;
				break;
			case 'notes':
				job.notesFound = f.count;
				break;
			case 'measured':
				job.measured = f.measured;
				this.measured = { ...this.measured, [f.measured.assetId]: f.measured };
		}
	}
}
