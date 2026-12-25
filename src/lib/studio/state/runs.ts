// Sections that are selected, as the ids of the first and the last that were clicked: they move,
// and some go, while they are selected.

import type { Project } from '../model';
import type { Run } from '../make/jobs';

export interface SectionPick {
	/** Where the selection began. */
	anchor: string;
	/** And how far it was extended. */
	head: string;
}

/** The run a pick stands for now; null: nothing of it is left. */
export function runOfPick(p: Pick<Project, 'sections'>, pick: SectionPick | null): Run | null {
	if (!pick) return null;
	const [a, b] = [pick.anchor, pick.head].map((id) => p.sections.findIndex((s) => s.id === id));
	if (a < 0 && b < 0) return null;
	const [first, last] = a < 0 ? [b, b] : b < 0 ? [a, a] : [Math.min(a, b), Math.max(a, b)];
	return { first, last };
}

export const idsOf = (p: Pick<Project, 'sections'>, run: Run | null): string[] =>
	run ? p.sections.slice(run.first, run.last + 1).map((s) => s.id) : [];
