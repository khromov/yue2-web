// Deleting the sounds and latents nothing uses any more. Takes, songs and projects are deleted
// without a thought for their files; now and then (after a project was opened, or some takes
// deleted) the editor calls `sweep`, which knows what every stored project and every step of the
// undo still plays.

import { newId } from '../model';
import { deleteFile, fileUse, type FileUse } from './assets';
import { listFiles } from './files';
import { heldLocks, holdLock, IMPORT_LOCK, SWEEP_LOCK, type Held } from './locks';
import { isOpenHere, storedProjects } from './projects';
import { addMentions, type Mentions } from './uses';

const MINUTE = 60_000;
/** Something written this recently may be on its way into a project. */
const MIN_AGE = 10 * MINUTE;
/** Times of files can be whole seconds. */
const ROUNDED = 2000;

export interface SweepOptions {
	/**
	 * Files younger than this stay, ms. 0 is for the person who has just deleted something and wants
	 * the room: then `since` has to know of everything under way in this tab.
	 */
	minAge?: number;
	/**
	 * When the oldest work of this tab's began that writes files before a project has them,
	 * Date.now(); Infinity: there is none. Files written since then stay.
	 */
	since?: () => number;
}

export interface SweepResult {
	/** Files. */
	deleted: number;
	bytes: number;
	/**
	 * Nothing was looked at: another tab is at work, whose undo steps can't be seen from here, or
	 * this browser can't tell whether one is.
	 */
	skipped: boolean;
}

/** This tab, for the sweeps of others: what it is at work on can't be seen from there. */
let here = '';

/**
 * The studio is open in this tab, for as long as it lives. A project open for writing says so too,
 * but a tab that only looks at one may still have a job for another, or takes that it could not
 * store any more.
 */
export function comeIn(): Promise<Held | null> {
	here ||= `${IMPORT_LOCK}:${newId()}`;
	return holdLock(here).catch(() => null);
}

const inUse = (use: FileUse, { ids, fitted }: Mentions) =>
	(use.kind === 'fitted' ? fitted : ids).has(use.id);

/** Whether another tab has the studio open or a project file coming in, or this one the latter. */
async function othersAtWork(): Promise<boolean> {
	const held = await heldLocks();
	const isMine = (name: string) => name === SWEEP_LOCK || name === here || isOpenHere(name);
	return !held || !held.every(isMine);
}

/**
 * Delete the files that no stored project uses and none of `steps`: every state the undo and the
 * redo of this tab's open project can come back to, and the present one (historySteps); and
 * whatever else names sounds that are needed. They are asked for after the stored projects have
 * been read. Stretched versions of sounds stay for the stored projects only: going back to a rate
 * that was tried makes its version again.
 */
export async function sweep(
	steps: () => Iterable<unknown>,
	{ minAge = MIN_AGE, since = () => Infinity }: SweepOptions = {}
): Promise<SweepResult> {
	const nothing: SweepResult = { deleted: 0, bytes: 0, skipped: true };
	const lock = await holdLock(SWEEP_LOCK);
	if (!lock) return nothing;
	try {
		// The order matters. Asked before: an import that ends meanwhile may have old files. Asked
		// once they are listed: one that wrote some of them is seen, or its project is read below.
		// Asked after: a tab that opened a project meanwhile may have dropped a take from it and
		// saved. What is not listed by now is too new to go.
		if (await othersAtWork()) return nothing;
		const files = await listFiles();
		// this tab's work that wrote some of them is under way still, or its project has them
		const began = since() - ROUNDED;
		if (await othersAtWork()) return nothing;
		const mentions: Mentions = { ids: new Set(), fitted: new Set() };
		for await (const project of storedProjects()) addMentions(project, mentions);
		if (await othersAtWork()) return nothing;
		const { ids } = mentions;
		for (const project of steps()) addMentions(project, { ids, fitted: new Set() });

		const done: SweepResult = { deleted: 0, bytes: 0, skipped: false };
		const now = Date.now();
		for (const file of files) {
			const use = fileUse(file);
			if (!use || now - file.modified < minAge || file.modified >= began) continue;
			// What a crash left of a file is of no use, whatever the file was to be
			if (!file.partOf && inUse(use, mentions)) continue;
			if (!(await deleteFile(file.name))) continue;
			done.deleted++;
			done.bytes += file.size;
		}
		return done;
	} finally {
		await lock.release();
	}
}
