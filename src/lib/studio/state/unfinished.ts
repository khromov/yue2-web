// What was being made when the page was closed or reloaded, kept for the next visit, which says so
// and offers to make it again. Read once and forgotten: another reload isn't told of it again.

import type { Order } from './orders';
import { store, stored } from './page';
import type { StudioJob } from './queue.svelte';

const KEY = 'yue2.studio.unfinished';

/** Enough of a job to name it and to ask for it again. */
export type Unfinished = Pick<StudioJob, 'kind' | 'stem' | 'sectionIds' | 'projectId'> & {
	order: Order;
};

/** The page is closing with these under way or in line. */
export function keepUnfinished(jobs: readonly StudioJob[]) {
	const kept = jobs
		// what only listens is asked for again where it is needed
		.filter((j) => j.active && j.lane === 'gpu')
		.map(({ kind, stem, sectionIds, projectId, order }): Unfinished => {
			return { kind, stem, sectionIds, projectId, order };
		});
	if (kept.length) store(KEY, JSON.stringify(kept));
}

export function takeUnfinished(): readonly Unfinished[] {
	const text = stored(KEY);
	if (text === null) return [];
	store(KEY, null);
	try {
		const all: unknown = JSON.parse(text);
		return Array.isArray(all) ? all.filter(isUnfinished) : [];
	} catch {
		return [];
	}
}

const isUnfinished = (x: Partial<Unfinished> | null): x is Unfinished =>
	!!x &&
	typeof x.projectId === 'string' &&
	Array.isArray(x.sectionIds) &&
	typeof x.order === 'object' &&
	x.order?.kind === x.kind;
