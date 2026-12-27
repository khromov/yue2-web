// Undo and redo over whole states that are never changed in place: an edit makes a new one that
// shares what it didn't touch, so a step costs little. A history is such a value itself: every
// function returns another, for a `$state.raw` to hold.

export interface HistoryStep<T> {
	/** The state before the edit in `past`, after it in `future`. */
	state: T;
	/** What the edit was: a key of the studio's texts. */
	label: string;
	/** When it began (`Edit.at`). */
	at: number;
}

export interface History<T> {
	readonly present: T;
	/** The oldest first. */
	readonly past: readonly HistoryStep<T>[];
	/** The next to redo first. */
	readonly future: readonly HistoryStep<T>[];
	/** What the last edit was of and when, while another of the same still joins it. */
	readonly open: { readonly thing: string; readonly at: number } | null;
}

export interface Edit {
	label: string;
	/**
	 * What is being edited ("track 5's level"): edits of one thing in quick succession (a fader
	 * being dragged, words being typed) are one step. Absent: a step of its own.
	 */
	thing?: string;
	/** Date.now() unless given. */
	at?: number;
}

/** Steps kept; the oldest go first. */
export const MAX_STEPS = 200;
/** How long after the last edit of a thing another still joins it, in ms. */
export const MERGE_WITHIN = 1000;

export function startHistory<T>(present: T): History<T> {
	return { present, past: [], future: [], open: null };
}

/** The history after an edit; the same one when it changed nothing. */
export function record<T>(h: History<T>, next: T, edit: Edit): History<T> {
	if (next === h.present) return h;
	const { label, thing, at = Date.now() } = edit;
	const open = thing === undefined ? null : { thing, at };
	const last = h.open;
	if (open && last && last.thing === thing && at - last.at <= MERGE_WITHIN)
		return { ...h, present: next, open };
	const past = [...h.past, { state: h.present, label, at }].slice(-MAX_STEPS);
	return { present: next, past, future: [], open };
}

/** The next edit is a step of its own, whatever it is of: the fader was let go. */
export function closeStep<T>(h: History<T>): History<T> {
	return h.open ? { ...h, open: null } : h;
}

export function undo<T>(h: History<T>): History<T> {
	const step = h.past.at(-1);
	if (!step) return h;
	const future = [{ ...step, state: h.present }, ...h.future];
	return { present: step.state, past: h.past.slice(0, -1), future, open: null };
}

export function redo<T>(h: History<T>): History<T> {
	const [step, ...future] = h.future;
	if (!step) return h;
	const past = [...h.past, { ...step, state: h.present }];
	return { present: step.state, past, future, open: null };
}

/** Label of what undo would take back; null: there is nothing. */
export const undoLabel = (h: History<unknown>) => h.past.at(-1)?.label ?? null;
export const redoLabel = (h: History<unknown>) => h.future[0]?.label ?? null;

/** Every state undo and redo can come back to, and the present one (sweep.ts asks). */
export function historySteps<T>(h: History<T>): T[] {
	return [...h.past.map((s) => s.state), h.present, ...h.future.map((s) => s.state)];
}
