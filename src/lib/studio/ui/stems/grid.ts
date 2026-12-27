// Clips held to the grid while they are dragged. A clip moves by whole bars, so that one that begins
// between them (a phrase with a pick-up, sung to the song) stays in time; its ends go to the bar lines
// themselves. Shift: beats. Ctrl or ⌘: anywhere.

import { beatsPerBar, type Meter } from '../../model';
import { SHORTEST } from '../../state/edits';

export type Grid = 'bar' | 'beat' | 'free';

export const gridOf = (e: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): Grid =>
	e.metaKey || e.ctrlKey ? 'free' : e.shiftKey ? 'beat' : 'bar';

/** Quarter notes from one line to the next; 0: there are none. */
export const stepOf = (grid: Grid, meter: Meter): number =>
	grid === 'bar' ? beatsPerBar(meter) : grid === 'beat' ? 4 / meter.unit : 0;

const SAME = 1e-6;

/** Where a clip at `start` is once it was moved by `by`, never before the song. */
export function movedTo(start: number, by: number, grid: Grid, meter: Meter): number {
	const step = stepOf(grid, meter);
	if (!step) return Math.max(0, start + by);
	const steps = Math.round(by / step);
	// as far back as whole steps go; from there on to the very start
	const least = -Math.floor((start + SAME) / step);
	return steps < least ? 0 : start + steps * step;
}

/** The nearest line. */
export function snapped(beat: number, grid: Grid, meter: Meter): number {
	const step = stepOf(grid, meter);
	return Math.max(0, step ? Math.round(beat / step) * step : beat);
}

export interface Stretch {
	from: number;
	to: number;
}

/** A clip with one of its ends taken to a beat: at a line, and never past the other end. */
export function trimmedTo(
	{ from, to }: Stretch,
	end: 'from' | 'to',
	beat: number,
	grid: Grid,
	meter: Meter
): Stretch {
	const step = stepOf(grid, meter);
	const at = snapped(beat, grid, meter);
	if (end === 'from') {
		// the last line that leaves something of it
		const last = step ? Math.ceil((to - SHORTEST) / step - SAME) * step : to - SHORTEST;
		const most = last > to - SHORTEST + SAME ? last - step : last;
		return { from: Math.max(0, Math.min(at, Math.max(most, Math.min(from, to - SHORTEST)))), to };
	}
	const first = step ? Math.floor((from + SHORTEST) / step + SAME) * step : from + SHORTEST;
	const least = first < from + SHORTEST - SAME ? first + step : first;
	return { from, to: Math.max(at, Math.min(least, Math.max(to, from + SHORTEST))) };
}
