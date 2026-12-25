// The projects there are: opening one closes the one before it, in one order whoever asks (change()).
// One tab writes a project at a time (store/projects.ts); a second one can look at it and take it over.

import { newId, type Project } from '../model';
import type { ReadOnlyReason } from '../store/errors';
import { packProject, PROJECT_FILE_EXTENSION, unpackProject } from '../store/file';
import {
	createProject,
	deleteProject,
	duplicateProject,
	listProjects,
	openProject,
	type OpenProject,
	type ProjectSummary
} from '../store/projects';
import { cleanName, saveFile } from '../audio/export';
import type { StudioDocument } from './document.svelte';
import { asStudioError, CodedError, type StudioError } from './errors';
import type { Gate } from './gate';
import { LAST_PROJECT_KEY } from './settings';
import { store, stored } from './page';
import { emptyProject, starterProject } from './starter';

export type { ProjectSummary };

export interface LibraryParts {
	doc: StudioDocument;
	gate: Gate;
	/** Puts into the open one what still comes in: a recording, a file. Why it could not; null: it did. */
	finish: () => Promise<StudioError | null>;
	/** The open one is closed, with all of it stored; and another one is open. */
	onLeave: (p: Project) => void;
	onOpen: (p: Project) => void;
	/** A project was deleted. */
	onDelete: (id: string) => void;
	/** The language's name for a copy of a project ("Song, copy"), and for one with no name. */
	copyName: (name: string) => string;
	fileName: (name: string) => string;
}

export class Library {
	private readonly parts: LibraryParts;

	/** Every project, the one changed last first; null: not read yet. */
	list = $state.raw<readonly ProjectSummary[] | null>(null);
	/** A project is being opened, or a file read: how far, 0..1, where that is known. */
	opening = $state(false);
	reading = $state<number | null>(null);
	/** What went wrong with the last thing asked of it. */
	problem = $state.raw<StudioError | null>(null);

	constructor(parts: LibraryParts) {
		this.parts = parts;
		parts.doc.onSaved = (p) => this.saved(p);
	}

	/** The open project's line says what it is now. */
	private saved(p: Project) {
		const line = this.list?.find((x) => x.id === p.id);
		if (!line) return;
		const { name, modifiedAt, tracks } = p;
		const bars = p.sections.reduce((sum, s) => sum + s.bars, 0);
		const bytes = p.assets.reduce((sum, a) => sum + a.bytes, 0);
		const others = this.list!.filter((x) => x !== line);
		this.list = [{ ...line, name, modifiedAt, bars, bytes, tracks: tracks.length }, ...others];
	}

	/** The open project's id; null: none is. */
	get openId(): string | null {
		return this.parts.doc.project.id || null;
	}

	async refresh(): Promise<void> {
		try {
			this.list = await listProjects();
		} catch (e) {
			this.problem = asStudioError(e);
		}
	}

	// -------------------------------------------------------------------------------- opening

	/**
	 * Opens a project; false: there is none, or the open one could not be stored first (`problem`), so
	 * that leaving it would lose something: `discard` leaves it all the same. `takeOver`: write it here
	 * though another tab has it, which can only look at it from then on.
	 */
	open(id: string, o: { takeOver?: boolean; discard?: boolean } = {}): Promise<boolean> {
		return this.succeeds(async () => {
			const { doc } = this.parts;
			if (id === doc.project.id && doc.readOnly === null) return;
			await this.change(() => this.handleOf(id, o.takeOver), o);
		});
	}

	/** Write it here, though another tab has it. */
	async takeOver(): Promise<boolean> {
		const id = this.openId;
		return id !== null && (await this.open(id, { takeOver: true }));
	}

	/**
	 * The way from the open project to another: what still comes into it is put there, it is stored, the
	 * next one is opened, and only then is this one let go. Whatever of that fails is thrown, with this
	 * one open as it was. `discard`: go though something of it can't be stored. `copy`: the next one is
	 * this one, made of it by that, so only what is not in it can be lost.
	 */
	private async change(
		next: () => Promise<OpenProject>,
		{ copy, discard = false }: { discard?: boolean; copy?: (p: Project) => Project } = {}
	): Promise<void> {
		const { doc, onLeave, onOpen } = this.parts;
		await this.settle(discard, !!copy);
		const before = doc.project;
		const handle = await next();
		try {
			// what was done while that one was opened
			await this.settle(discard, !!copy);
		} catch (e) {
			await handle.close();
			throw e;
		}
		const late = copy && doc.project !== before ? copy(doc.project) : undefined;
		if (doc.isOpen) onLeave(doc.project);
		const shown = doc.show(handle, late);
		store(LAST_PROJECT_KEY, handle.project.id);
		onOpen(handle.project);
		await shown;
	}

	private async settle(discard: boolean, copied = false): Promise<void> {
		const { doc, finish } = this.parts;
		if (!doc.isOpen) return;
		const lost = await finish();
		const stored = await doc.settle();
		if ((stored || copied) && !lost) return;
		if (!discard) throw new CodedError((lost ?? doc.problem)?.code ?? 'storage-full');
	}

	private async handleOf(id: string, takeOver = false): Promise<OpenProject> {
		const { doc } = this.parts;
		const handle = await openProject(id, { takeOver, onLost: () => doc.lost() });
		if (handle) return handle;
		await this.refresh();
		throw new CodedError('project-gone');
	}

	/**
	 * The first project of a visit: the one asked for (the address has it), else the one open last,
	 * else the newest, else the starter song. Resolves to whether the one asked for was there.
	 */
	async openFirst(asked: string | null): Promise<boolean> {
		await this.refresh();
		const known = (this.list ?? []).map((p) => p.id);
		const wanted = [asked, stored(LAST_PROJECT_KEY), ...known];
		for (const id of wanted) {
			if (!id || !known.includes(id)) continue;
			// one that can't be read at all is no reason to show none
			if (await this.open(id)) return !asked || id === asked;
		}
		if (await this.create(starterProject())) return !asked;
		// this browser stores nothing: then it lasts as long as the page
		const p = starterProject();
		this.parts.doc.showUnsaved(p);
		this.parts.onOpen(p);
		return !asked;
	}

	// -------------------------------------------------------------------------------- making

	/** A new one, empty unless told what of, stored and open. */
	create(project: Project = emptyProject()): Promise<boolean> {
		return this.succeeds(() => this.change(() => this.made(project)));
	}

	private async made(project: Project): Promise<OpenProject> {
		await createProject(project);
		await this.refresh();
		return this.handleOf(project.id);
	}

	/** The song a first visit finds, once more. */
	createStarter(): Promise<boolean> {
		return this.create(starterProject());
	}

	/** A copy of a project, open or not, as it is stored; it isn't opened. */
	duplicate(id: string): Promise<string | null> {
		return this.attempt(async () => {
			const { doc, copyName } = this.parts;
			const isOpen = id === doc.project.id;
			if (isOpen) await doc.save();
			const name = isOpen ? doc.project.name : (this.list?.find((p) => p.id === id)?.name ?? '');
			const copy = await duplicateProject(id, copyName(name));
			await this.refresh();
			return copy;
		});
	}

	/**
	 * The open project as it is on the page as one of its own, and opened: for when it can't be
	 * stored where it was, because another tab has taken it.
	 */
	saveCopy(): Promise<boolean> {
		return this.succeeds(async () => {
			const { doc, copyName } = this.parts;
			const now = Date.now();
			const name = copyName(doc.project.name);
			const own = { id: newId(), name, createdAt: now, modifiedAt: now };
			const copy = (p: Project) => ({ ...p, ...own });
			await this.change(() => this.made(copy(doc.project)), { copy });
		});
	}

	/**
	 * Deletes a project for good; there is no undo, so ask. When it is the open one, the next is opened,
	 * or a new empty one where none is left.
	 */
	remove(id: string): Promise<boolean> {
		return this.succeeds(async () => {
			const { doc, onLeave, onDelete } = this.parts;
			const isOpen = id === doc.project.id;
			// it may have to stay
			if (isOpen) await this.settle(true);
			const letGo = isOpen ? await doc.close() : null;
			try {
				await deleteProject(id);
			} catch (e) {
				if (letGo) await doc.reopen(letGo, () => openProject(id, { onLost: () => doc.lost() }));
				throw e;
			}
			if (isOpen) onLeave(doc.project);
			onDelete(id);
			if (isOpen) doc.clear();
			await this.refresh();
			if (isOpen) await this.openAnother();
		});
	}

	/** One is always open: the first that can be read, else a new one. */
	private async openAnother(): Promise<void> {
		for (const { id } of this.list ?? []) {
			const opened = this.change(() => this.handleOf(id));
			if (await opened.then(() => true).catch(() => false)) return;
		}
		await this.change(() => this.made(emptyProject()));
	}

	// -------------------------------------------------------------------------------- files

	/** The open project with all its sounds as a .yue2 file for the person to save. */
	exportFile(): Promise<{ bytes: number; missing: readonly string[] } | null> {
		return this.attempt(async () => {
			const { project } = this.parts.doc;
			const packed = await packProject(project);
			const name = cleanName(this.parts.fileName(project.name)) + PROJECT_FILE_EXTENSION;
			saveFile(await packed.blob(), name);
			return { bytes: packed.size, missing: packed.missing };
		});
	}

	/** A .yue2 file as a new project, opened. What of it could not be read is in doc.opened. */
	importFile(file: Blob, signal?: AbortSignal): Promise<boolean> {
		return this.succeeds(async () => {
			this.reading = 0;
			try {
				const { project, problems, missing } = await unpackProject(file, {
					signal,
					// it may begin again when storage had to be cleared for it
					onProgress: (done, total) =>
						(this.reading = Math.max(this.reading ?? 0, total ? done / total : 0))
				});
				// there now, also when the open one can't be left for it
				await this.refresh();
				await this.change(() => this.handleOf(project.id));
				this.parts.doc.opened = { problems, missing, fromFile: true };
			} finally {
				this.reading = null;
			}
		});
	}

	/** One at a time; what goes wrong is told by `problem` and null. */
	private attempt<T>(work: () => Promise<T>): Promise<T | null> {
		return this.parts.gate.run(async () => {
			this.problem = null;
			this.opening = true;
			try {
				return await work();
			} catch (e) {
				this.problem = asStudioError(e);
				return null;
			} finally {
				this.opening = false;
			}
		});
	}

	/** The same for what only works or doesn't. */
	private async succeeds(work: () => Promise<void>): Promise<boolean> {
		return (await this.attempt(async () => (await work(), true))) ?? false;
	}

	/** What the other tab said when this one came: why the open project can't be edited. */
	get readOnly(): ReadOnlyReason | null {
		return this.parts.doc.readOnly;
	}
}
