// Whether the introduction comes by itself: once, to who finds the song every first visit finds.

import type { Project } from '../../model';
import { store, stored } from '../../state/page';

/** Set once it was closed or finished. The studio's tests set it to get past it (e2e/studio.ts). */
export const INTRO_KEY = 'yue2.studio.intro';

export const introduced = (): boolean => stored(INTRO_KEY) !== null;
export const setIntroduced = () => store(INTRO_KEY, '1');

/** The song to begin with is open, the only one there is, and nothing was made in it yet. */
export const isStarter = (
	project: Pick<Project, 'sections' | 'songs' | 'tracks'>,
	songs: number | undefined
): boolean =>
	songs === 1 && project.sections.length > 1 && !project.songs.length && !project.tracks.length;

type Locks = Pick<LockManager, 'request'>;

/**
 * For as long as it is open: false when another tab shows it already. `until` settles when it is
 * closed. A browser without locks shows it in both.
 */
export function inThisTab(
	until: Promise<unknown>,
	locks: Locks | undefined = globalThis.navigator?.locks
): Promise<boolean> {
	if (!locks) return Promise.resolve(true);
	return new Promise((resolve) => {
		locks
			.request(INTRO_KEY, { ifAvailable: true }, async (lock) => {
				resolve(lock !== null);
				if (lock) await until;
			})
			.catch(() => resolve(true));
	});
}
