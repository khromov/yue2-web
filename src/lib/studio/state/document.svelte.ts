// The open project: its history, and its way into storage. Every edit in the studio goes through
// here, and what the jobs make too.

import { ReadOnlyError, type ReadOnlyReason } from '../store/errors';
import {
	closeStep,
	historySteps,
	record,
	redo,
	redoLabel,
	startHistory,
	undo,
	undoLabel,
	type History
} from '../store/history';
import { whatPlays } from '../make/takes';
import type { Project } from '../model';
import type { OpenProject } from '../store/projects';
import { asStudioError, studioError, type StudioError } from './errors';
import { land, landQuietly, plainLabel, type Arrival } from './landing';
import { NO_PROJECT } from './starter';

/** What an edit waits for the next one before it is stored, and at most, ms. */
const PAUSE = 700;
const AT_MOST = 5000;

/**
 * saved: storage has it all; waiting: a moment, more may come; saving; failed: `problem` says why, and
 * the next edit or save() tries again; never: this browser keeps nothing for the page.
 */
export type SaveState = 'saved' | 'waiting' | 'saving' | 'failed' | 'never';

/** Why the project can only be looked at (store/errors.ts); null: it can be edited. */
export type ReadOnly = ReadOnlyReason | null;

export type Landed = Omit<Arrival<Project>, 'asked' | 'heard'> & { asked?: number };

export class StudioDocument {
	private history = $state.raw<History<Project>>(startHistory(NO_PROJECT));
	private handle: OpenProject | null = null;
	/** Opens it anew: `handle` was let go, and there is no other yet. */
	private again: (() => Promise<OpenProject | null>) | null = null;
	private timer: ReturnType<typeof setTimeout> | undefined;
	/** When the oldest edit was made that is not stored. */
	private since = 0;
	/** When the last step began, or a job was asked for: no two at the same time (tick()). */
	private clock = 0;
	/** The state storage has. */
	private stored: Project | null = null;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing is drawn from it
	private readonly listeners = new Set<(p: Project) => void>();

	/** The project as it is now: plain data, another object after every edit. */
	readonly project = $derived(this.history.present);
	readonly undoLabel = $derived(readable(undoLabel(this.history)));
	readonly redoLabel = $derived(readable(redoLabel(this.history)));

	/** Told of the project as it was stored. */
	onSaved: (p: Project) => void = () => {};

	readOnly = $state<ReadOnly>('closed');
	saving = $state<SaveState>('saved');
	/** Why saving failed. */
	problem = $state.raw<StudioError | null>(null);
	/** Date.now() of the last save. */
	savedAt = $state(0);
	/** What could not be read of it, and sounds that are gone from storage, or were damaged in its file. */
	opened = $state.raw<{
		problems: readonly string[];
		missing: readonly string[];
		fromFile?: boolean;
	}>({ problems: [], missing: [] });

	get isOpen(): boolean {
		return this.project.id !== '';
	}

	/** Told after every change, also of which project it is. */
	onChange(listener: (p: Project) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private tell() {
		for (const listener of this.listeners) listener(this.project);
	}

	// -------------------------------------------------------------------------------- open, close

	/**
	 * This one from here on, in place of the one before it. That one is let go after: with nothing to
	 * wait for between settle() and here, no edit falls between the two. `project`: it as it is to be,
	 * where that is no longer how it was stored.
	 */
	async show(handle: OpenProject, project: Project = handle.project): Promise<void> {
		const before = this.handle;
		this.handle = handle;
		this.again = null;
		this.history = startHistory(project);
		this.stored = handle.project;
		this.readOnly = handle.access === 'write' ? null : handle.access;
		this.opened = { problems: handle.problems, missing: handle.missing };
		this.saving = 'saved';
		this.problem = null;
		this.savedAt = handle.project.modifiedAt;
		this.tell();
		if (this.isUnsaved) this.saveSoon();
		await before?.close();
	}

	/** A project only this page has: where the browser stores nothing. */
	showUnsaved(project: Project) {
		this.handle = null;
		this.history = startHistory(project);
		this.stored = null;
		this.readOnly = null;
		this.opened = { problems: [], missing: [] };
		this.saving = 'never';
		this.problem = studioError('no-storage');
		this.tell();
	}

	/** The store says that it can't be written from here any more. */
	lost() {
		if (!this.handle || this.handle.access === 'write') return;
		this.readOnly = this.handle.access;
		clearTimeout(this.timer);
		if (this.stored !== this.project) {
			this.saving = 'failed';
			this.problem = studioError('read-only');
		}
	}

	/**
	 * Lets it go, to be deleted: clear() then, or reopen() with what this gives, where that can't be.
	 * null: only this page has it, and there was nothing to let go.
	 */
	async close(): Promise<OpenProject | null> {
		const { handle } = this;
		this.handle = null;
		await handle?.close();
		return handle;
	}

	/**
	 * The same project once more, with all that is on the page. Where it can't be opened either, it is
	 * edited on, and every save tries to.
	 */
	async reopen(before: OpenProject, open: () => Promise<OpenProject | null>): Promise<void> {
		this.handle = before;
		// asked for by two saves, it is the same one: opened twice, the first would be closed
		let coming: Promise<OpenProject | null> | null = null;
		this.again = () => (coming ??= open().finally(() => (coming = null)));
		try {
			await this.openAgain(this.again);
		} catch (e) {
			if (e instanceof ReadOnlyError) this.readOnly = e.reason;
		}
		if (this.isUnsaved) this.saveSoon();
	}

	private async openAgain(again: () => Promise<OpenProject | null>): Promise<OpenProject> {
		const before = this.handle;
		const handle = await again();
		if (!handle) throw new ReadOnlyError('gone');
		if (this.handle === before) {
			this.handle = handle;
			this.again = null;
			this.readOnly = handle.access === 'write' ? null : handle.access;
		}
		return handle;
	}

	/** Nothing is open. */
	clear() {
		this.handle = null;
		this.again = null;
		clearTimeout(this.timer);
		this.history = startHistory(NO_PROJECT);
		this.stored = null;
		this.readOnly = 'closed';
		this.saving = 'saved';
		this.problem = null;
		this.tell();
	}

	// -------------------------------------------------------------------------------- editing

	/**
	 * An edit: `change` gets the project and gives another, never changing the one it got. `label` is
	 * a key of the texts for "Undo: …". Edits of one `thing` in quick succession (a fader being
	 * dragged, words being typed) are one step. false: nothing changed, or it can't be edited.
	 */
	edit(label: string, change: (p: Project) => Project, thing?: string): boolean {
		if (this.readOnly !== null) return false;
		const at = this.tick();
		return this.become(record(this.history, change(this.project), { label, thing, at }));
	}

	/** Now, and later than every step there is, however fast they come. */
	private tick(): number {
		return (this.clock = Math.max(Date.now(), this.clock + 1));
	}

	/** Something is asked for that lands later: the moment, for land(). What is edited next comes after it. */
	mark(): number {
		this.endStep();
		return this.tick();
	}

	/** The fader was let go: the next edit of it is a step of its own. */
	endStep() {
		this.history = closeStep(this.history);
	}

	undo(): boolean {
		return this.readOnly === null && this.become(undo(this.history));
	}

	redo(): boolean {
		return this.readOnly === null && this.become(redo(this.history));
	}

	/**
	 * What a job made, or a recording (landing.ts). Also when it is read-only by now: a copy can still
	 * keep it. `asked`: the mark() of when it was asked for; absent: it comes as the last step.
	 */
	land({ asked = this.tick(), ...arrival }: Landed) {
		this.become(land(this.history, { ...arrival, asked, heard: whatPlays }));
	}

	landQuietly(change: (p: Project) => Project) {
		this.become(landQuietly(this.history, change));
	}

	/** Every state undo can come back to: what storage must keep the sounds of. */
	steps(): Project[] {
		return historySteps(this.history);
	}

	private become(next: History<Project>): boolean {
		if (next === this.history) return false;
		const before = this.project;
		this.history = next;
		if (this.project === before) return true;
		this.tell();
		this.saveSoon();
		return true;
	}

	// -------------------------------------------------------------------------------- saving

	private saveSoon() {
		if (this.saving === 'never') return;
		if (this.readOnly !== null) {
			this.saving = 'failed';
			this.problem = studioError('read-only');
			return;
		}
		const now = Date.now();
		if (this.saving !== 'waiting') this.since = now;
		if (this.saving !== 'saving') this.saving = 'waiting';
		clearTimeout(this.timer);
		const wait = Math.max(0, Math.min(PAUSE, this.since + AT_MOST - now));
		this.timer = setTimeout(() => void this.save(), wait);
	}

	/** Stores it now, if there is anything to store. Never rejects: `saving` says how it went. */
	async save(): Promise<void> {
		clearTimeout(this.timer);
		const { again, project } = this;
		let { handle } = this;
		if (!handle || this.readOnly !== null || project === this.stored) return;
		this.saving = 'saving';
		try {
			if (again) handle = await this.openAgain(again);
			const at = await handle.save(project);
			if (handle !== this.handle) return;
			this.stored = project;
			this.savedAt = at;
			this.problem = null;
			this.onSaved({ ...project, modifiedAt: at });
			// edited meanwhile: that is still to come
			if (this.project === project) this.saving = 'saved';
			else {
				this.saving = 'waiting';
				this.since = Date.now();
				this.saveSoon();
			}
		} catch (e) {
			if (handle !== this.handle) return;
			if (e instanceof ReadOnlyError) this.readOnly = e.reason;
			this.saving = 'failed';
			this.problem = asStudioError(e);
		}
	}

	/** Stores all there is, what is edited meanwhile too. false: it can't be, and `problem` says why. */
	async settle(): Promise<boolean> {
		while (this.isUnsaved) {
			await this.save();
			if (this.saving === 'failed' || this.readOnly !== null) return !this.isUnsaved;
		}
		return true;
	}

	/**
	 * Whether closing it now would lose something: also what came in when another tab had taken it, for
	 * which there is a copy.
	 */
	get isUnsaved(): boolean {
		return this.handle !== null && this.project !== this.stored;
	}
}

const readable = (label: string | null) => label && plainLabel(label);
