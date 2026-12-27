// What a job made, or a recording, into the history of its project. It is never undone away: what arrives
// is put into every state of the history, unheard where it wasn't there yet, so that it stays in the
// lists of takes until the person deletes it. What can be undone is that it is heard, as one step,
// however often the job delivers. That step stands where it was asked for: what the person has
// edited since then is undone first, and takes nothing with it.

import type { History, HistoryStep } from '../store/history';

type Change<T> = (state: T) => T;

export interface Arrival<T> {
	/** jobLabel() */
	label: string;
	/** Into the states from the step on: it may be heard in them. */
	change: Change<T>;
	/**
	 * Into those before it, where it isn't heard. Absent: they stay as they were, and undo takes back all
	 * of it (notes that were found, a file that came in).
	 */
	keep?: Change<T>;
	/** What is heard of a state: where that stays the same, there is nothing to undo, and no step. */
	heard?: (state: T) => string;
	/** When it was asked for, on the clock of the steps (HistoryStep.at). */
	asked: number;
	/**
	 * Without `keep`: whether a state after the job's step, which was undone, is one that this is for. It
	 * goes there then, and not into the present.
	 */
	again?: (state: T) => boolean;
}

/** The label a job's step has in the history: the text's key, and which job. */
export const jobLabel = (label: string, jobId: string) => `${label}#${jobId}`;
/** The text's key alone, for showing. */
export const plainLabel = (label: string) => label.replace(/#.*$/, '');

const each = <T>(steps: readonly HistoryStep<T>[], change: Change<T>): HistoryStep<T>[] =>
	steps.map((s) => ({ ...s, state: change(s.state) }));

/** Into every state, as no step: the record of a song that nobody hears yet. */
export function landQuietly<T>(h: History<T>, change: Change<T>): History<T> {
	return {
		...h,
		present: change(h.present),
		past: each(h.past, change),
		future: each(h.future, change)
	};
}

export function land<T>(h: History<T>, arrival: Arrival<T>): History<T> {
	const { label, change, keep, again, asked } = arrival;
	const { past, present, future } = h;
	const before = keep ?? ((state: T) => state);

	const at = past.findLastIndex((s) => s.label === label);
	// a step has the state before it: this one's is one of those
	if (at >= 0)
		return {
			...h,
			past: [...each(past.slice(0, at + 1), before), ...each(past.slice(at + 1), change)],
			present: change(present),
			future: each(future, change)
		};

	const undone = future.findIndex((s) => s.label === label && (keep || again?.(s.state)));
	if (undone >= 0)
		return {
			...h,
			past: each(past, before),
			present: before(present),
			future: [...each(future.slice(0, undone), before), ...each(future.slice(undone), change)]
		};

	const next = change(present);
	if (next === present) return h;
	const isHeard = (state: T) => arrival.heard?.(before(state)) !== arrival.heard?.(change(state));
	if (keep && arrival.heard && !isHeard(present)) return landQuietly(h, keep);

	let to = past.length;
	while (to > 0 && past[to - 1].at > asked) to--;
	// it would be a step that does nothing: what it is heard for was edited since
	if (to < past.length && arrival.heard && !isHeard(past[to].state)) to = past.length;
	const last = to === past.length;
	const step = { state: before(last ? present : past[to].state), label, at: asked };
	return {
		present: next,
		past: [...each(past.slice(0, to), before), step, ...each(past.slice(to), change)],
		// what was undone can still be redone
		future: each(future, change),
		// words that are being typed go on being one step
		open: last ? null : h.open
	};
}
