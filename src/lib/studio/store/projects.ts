// The studio's projects in IndexedDB. A project is stored whole at every save, in one transaction
// with its line for the list, so a crash leaves the save before it or this one.
//
// One tab writes a project at a time: opening it takes a Web Lock. A second tab gets it to look at
// (`access` 'busy') and may take it over, which ends the first one's writing. Every save also
// carries on from a number, so that where the locks fail a tab still can't write over what another
// saved.

import { newId, type Asset, type Project } from '../model';
import { lookUpSounds, withRoom } from './assets';
import { result, transact } from './db';
import { ReadOnlyError, type ReadOnlyReason } from './errors';
import { holdLock, projectLock, type Held } from './locks';
import { parseProject } from './parse';
import { usedSounds } from './uses';

/** A line of the list of projects. */
export interface ProjectSummary {
	id: string;
	name: string;
	createdAt: number;
	modifiedAt: number;
	bars: number;
	tracks: number;
	/** Of its sounds. Copies of a project share theirs. */
	bytes: number;
}

interface SummaryRow extends ProjectSummary {
	/** Goes up by one at every save. */
	revision: number;
}

export type Access = 'write' | ReadOnlyReason;

/** For a tab that is just being reloaded to let go of its lock, in ms. */
const LOCK_WAIT = 600;

function summarise(p: Project, revision: number): SummaryRow {
	const used = usedSounds(p);
	return {
		id: p.id,
		name: p.name,
		createdAt: p.createdAt,
		modifiedAt: p.modifiedAt,
		bars: p.sections.reduce((n, s) => n + s.bars, 0),
		tracks: p.tracks.length,
		bytes: p.assets.reduce((n, a) => n + (used.has(a.id) ? a.bytes : 0), 0),
		revision
	};
}

/** `claim`: whoever is writing it can't any more, not even with a save already on its way. */
const readRow = (id: string, claim = false) =>
	transact(['projects', 'summaries'], claim ? 'readwrite' : 'readonly', async (store) => {
		const summary = await result<SummaryRow | undefined>(store('summaries').get(id));
		const raw = await result<unknown>(store('projects').get(id));
		if (!summary || raw === undefined) return null;
		if (claim) {
			summary.revision++;
			await result(store('summaries').put(summary));
		}
		return { raw, revision: summary.revision };
	});

/** Every stored project as it is stored, one at a time: they can be large. */
export async function* storedProjects(): AsyncGenerator<unknown> {
	const ids = await transact(['projects'], 'readonly', (store) =>
		result<IDBValidKey[]>(store('projects').getAllKeys())
	);
	for (const id of ids)
		yield await transact(['projects'], 'readonly', (store) =>
			result<unknown>(store('projects').get(id))
		);
}

/** The one changed last first. */
export async function listProjects(): Promise<ProjectSummary[]> {
	const rows = await transact(['summaries'], 'readonly', (store) =>
		result<SummaryRow[]>(store('summaries').getAll())
	);
	return rows
		.map(({ id, name, createdAt, modifiedAt, bars, tracks, bytes }) => ({
			id,
			name,
			createdAt,
			modifiedAt,
			bars,
			tracks,
			bytes
		}))
		.sort((a, b) => b.modifiedAt - a.modifiedAt);
}

/** Store a new project; fails when its id is taken. Open it to go on writing it. */
export async function createProject(p: Project): Promise<void> {
	await withRoom(() =>
		transact(['projects', 'summaries'], 'readwrite', async (store) => {
			store('summaries').add(summarise(p, 1));
			await result(store('projects').add(p));
		})
	);
}

// ------------------------------------------------------------------------------------ open

const openHere = new Map<string, OpenProject>();
/** The last call for a project that is still at it: the next one waits, as for another tab. */
const opening = new Map<string, Promise<unknown>>();

export class OpenProject {
	private saves: Promise<unknown> = Promise.resolve();
	private state: Access;
	private closing: Promise<void> | null = null;

	/** Use openProject(). */
	constructor(
		/** As it was read; from then on the editor's own copy is what counts. */
		readonly project: Project,
		/** Where something of it could not be read ("tracks[2].clips[0].gain"). */
		readonly problems: string[],
		/** Ids of sounds it uses that can't be played: not in storage, or damaged there. */
		readonly missing: string[],
		private revision: number,
		private lock: Held | null,
		access: Access,
		private onLost?: () => void
	) {
		this.state = access;
	}

	/** 'write', or why it can only be looked at. */
	get access(): Access {
		return this.state;
	}

	/**
	 * Store the project, all of it or (throwing) nothing: StorageFullError, or ReadOnlyError with
	 * `access` changed to its reason. Plain data only: a `$state.raw` value or a `$state.snapshot`.
	 * Saves run one after the other. Resolves to the time it is stored with as `modifiedAt`.
	 */
	save(project: Project): Promise<number> {
		const save = this.saves.then(() => this.write(project));
		this.saves = save.catch(() => {});
		return save;
	}

	private async write(project: Project): Promise<number> {
		if (this.state !== 'write') throw new ReadOnlyError(this.state);
		if (project.id !== this.project.id) throw new Error('This is another project.');
		const modifiedAt = Date.now();
		const next = this.revision + 1;
		const row = summarise({ ...project, modifiedAt }, next);
		const conflict = await withRoom(() =>
			transact(['projects', 'summaries'], 'readwrite', async (store) => {
				const stored = await result<SummaryRow | undefined>(store('summaries').get(project.id));
				if (!stored) return 'gone';
				if (stored.revision !== this.revision) return 'lost';
				store('summaries').put(row);
				await result(store('projects').put({ ...project, modifiedAt }));
				return null;
			})
		);
		if (conflict) {
			await this.end(conflict);
			throw new ReadOnlyError(conflict);
		}
		this.revision = next;
		return modifiedAt;
	}

	/** Another tab has taken it over. */
	lose() {
		if (this.state === 'write') void this.end('lost');
	}

	private async end(why: ReadOnlyReason): Promise<void> {
		this.state = why;
		const free = this.lock?.release();
		this.lock = null;
		if (why !== 'closed') this.onLost?.();
		await free;
	}

	/** Finish the saves under way and let other tabs write it: they can, once this resolves. */
	close(): Promise<void> {
		this.closing ??= this.saves.then(async () => {
			await this.end('closed');
			if (openHere.get(this.project.id) === this) openHere.delete(this.project.id);
		});
		return this.closing;
	}
}

export interface OpenOptions {
	/** Write it here even if another tab has it open: that one can only look at it from then on. */
	takeOver?: boolean;
	/** It can no longer be written from here; `access` says why. */
	onLost?: () => void;
}

/**
 * Open a project for writing, or for looking at it when `access` says something else than 'write'.
 * null: there is none with this id. Close it when done. Opened again in this tab, even before the
 * first call is through, it belongs to the last: the handle before it is 'closed'.
 */
export function openProject(id: string, options?: OpenOptions): Promise<OpenProject | null> {
	const before = opening.get(id) ?? Promise.resolve();
	const job = before
		.catch(() => {})
		.then(() => open(id, options))
		.finally(() => opening.get(id) === job && opening.delete(id));
	opening.set(id, job);
	return job;
}

async function open(
	id: string,
	{ takeOver, onLost }: OpenOptions = {}
): Promise<OpenProject | null> {
	await openHere.get(id)?.close();
	let opened: OpenProject | null = null;
	let lost = false;
	const lock = await holdLock(projectLock(id), {
		steal: takeOver,
		wait: LOCK_WAIT,
		onLost: () => {
			lost = true;
			opened?.lose();
		}
	});
	try {
		// Read once the lock is ours: whoever had it has finished writing
		const row = await readRow(id, takeOver);
		const parsed = row && parseProject(row.raw);
		if (!row || !parsed) {
			await lock?.release();
			if (row) throw new Error('Nothing of this project can be read.');
			return null;
		}
		const { project, missing } = await withSounds(parsed.project);
		const access = parsed.newer ? 'newer' : lock ? 'write' : 'busy';
		if (access !== 'write') await lock?.release();
		const { problems } = parsed;
		opened = new OpenProject(project, problems, missing, row.revision, lock, access, onLost);
		if (lost) opened.lose();
		else if (access === 'write') openHere.set(id, opened);
		return opened;
	} catch (e) {
		await lock?.release();
		throw e;
	}
}

/** Sounds in use whose entry in `assets` was lost or is wrong say themselves what they are. */
async function withSounds(p: Project): Promise<{ project: Project; missing: string[] }> {
	const sounds = await lookUpSounds(usedSounds(p), p.assets);
	const listed = new Map(p.assets.map((a) => [a.id, a]));
	const missing: string[] = [];
	const found = new Map<string, Asset>();
	for (const [id, asset] of sounds) {
		if (!asset) missing.push(id);
		else if (asset !== listed.get(id)) found.set(id, asset);
	}
	if (!found.size) return { project: p, missing };
	const assets = [...p.assets.filter((a) => !found.has(a.id)), ...found.values()];
	return { project: { ...p, assets }, missing };
}

/** Whether this tab has the project with this lock open for writing. */
export function isOpenHere(lockName: string): boolean {
	return [...openHere.values()].some(
		(p) => p.access === 'write' && projectLock(p.project.id) === lockName
	);
}

// ------------------------------------------------------------------------------------ closed ones

/** Do something to a project no tab has open; ReadOnlyError 'busy' when one does, this one too. */
async function whileClosed<T>(id: string, fn: () => Promise<T>): Promise<T> {
	const lock = await holdLock(projectLock(id));
	if (!lock) throw new ReadOnlyError('busy');
	try {
		return await fn();
	} finally {
		await lock.release();
	}
}

/**
 * A copy of a project as it was saved last, open or not; resolves to the copy's id. The two share
 * their sounds, which never change and stay as long as either is there.
 */
export async function duplicateProject(id: string, name: string): Promise<string> {
	const copy = newId();
	await withRoom(() =>
		transact(['projects', 'summaries'], 'readwrite', async (store) => {
			const summary = await result<SummaryRow | undefined>(store('summaries').get(id));
			const raw = await result<Project | undefined>(store('projects').get(id));
			if (!summary || !raw) throw new ReadOnlyError('gone');
			const now = Date.now();
			const change = { id: copy, name, createdAt: now, modifiedAt: now };
			store('summaries').add({ ...summary, ...change, revision: 1 });
			await result(store('projects').add({ ...raw, ...change }));
		})
	);
	return copy;
}

/** Delete a project that isn't open. Its sounds go with the next sweep (sweep.ts). */
export async function deleteProject(id: string): Promise<void> {
	await whileClosed(id, () =>
		transact(['projects', 'summaries'], 'readwrite', async (store) => {
			store('summaries').delete(id);
			await result(store('projects').delete(id));
		})
	);
}
