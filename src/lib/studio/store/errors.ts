// What can go wrong in the store that the editor has words for: it tells them apart by class and
// `reason`, never by the message.

/** The browser won't give the site more room. */
export class StorageFullError extends Error {
	constructor(cause?: unknown) {
		super('The browser is out of storage for this site.', { cause });
		this.name = 'StorageFullError';
	}
}

/** A sound's or a song's latents' file is not there (storage cleared, or an import without it). */
export class SoundMissingError extends Error {
	constructor(readonly id: string) {
		super(`The sound ${id} is not in this browser's storage.`);
		this.name = 'SoundMissingError';
	}
}

/**
 * Why a project can't be written from here.
 *   busy    another tab has it open
 *   lost    another tab took it over, or wrote to it since it was read
 *   newer   a later version of the app wrote it: saving would drop what this one doesn't know
 *   gone    it was deleted
 *   closed  this handle was closed
 */
export type ReadOnlyReason = 'busy' | 'lost' | 'newer' | 'gone' | 'closed';

export class ReadOnlyError extends Error {
	constructor(readonly reason: ReadOnlyReason) {
		super(`The project can't be saved from here (${reason}).`);
		this.name = 'ReadOnlyError';
	}
}

/**
 * Why a file is no project.
 *   not-a-project  no ZIP, or none with a project in it
 *   damaged        cut short or inconsistent
 *   too-big        past what any real project needs
 *   newer          made by a later version of the app
 */
export type ProjectFileReason = 'not-a-project' | 'damaged' | 'too-big' | 'newer';

export class ProjectFileError extends Error {
	constructor(
		readonly reason: ProjectFileReason,
		message: string,
		options?: ErrorOptions
	) {
		super(message, options);
		this.name = 'ProjectFileError';
	}
}

export function errorName(e: unknown): string {
	return e instanceof Error || e instanceof DOMException ? e.name : '';
}

/** Out-of-room errors as StorageFullError, everything else as it is. */
export function storageError(e: unknown): Error {
	if (errorName(e) === 'QuotaExceededError') return new StorageFullError(e);
	return e instanceof Error ? e : new Error(String(e));
}
