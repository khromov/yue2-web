// Levels in dB as they are typed, and the keys of a section's own level.

import { GAIN_RANGE } from '../../state/edits';
import { SILENCE } from '../kit/taper';

const toTenth = (db: number) => Math.round(db * 10) / 10 || 0;

const within = (db: number, [low, high]: readonly [number, number]) =>
	Math.max(low, Math.min(high, db));

/**
 * What was typed as a level: "-6", "−6,5", "+2 dB"; "-inf", "−∞" and "off" are silence where the
 * range has it. Held within the range, to a tenth. null: that is no level.
 */
export function readDb(text: string, range: readonly [number, number]): number | null {
	const typed = text
		.trim()
		.toLowerCase()
		.replace(/\s*(db|дб)$/, '')
		.replace(/[−–—]/g, '-')
		.replace(',', '.');
	if (range[0] <= SILENCE && /^-?\s*(∞|inf|infinity)$|^off$/.test(typed)) return range[0];
	if (!/^[+-]?\s*(\d+\.?\d*|\.\d+)$/.test(typed)) return null;
	return toTenth(within(Number(typed.replace(/\s/g, '')), range));
}

/**
 * Where a key leads a section's own level; null: another key. Half a dB at a time, as less is not
 * heard; a tenth with Shift.
 */
export function offsetAfterKey(
	db: number,
	key: string,
	fine: boolean,
	rest: number
): number | null {
	const by = (step: number) => toTenth(within(db + step, GAIN_RANGE));
	const step = fine ? 0.1 : 0.5;
	switch (key) {
		case 'ArrowUp':
		case 'ArrowRight':
			return by(step);
		case 'ArrowDown':
		case 'ArrowLeft':
			return by(-step);
		case 'PageUp':
			return by(3);
		case 'PageDown':
			return by(-3);
		case 'Home':
			return GAIN_RANGE[0];
		case 'End':
			return GAIN_RANGE[1];
		case 'Delete':
		case 'Backspace':
			return rest;
		default:
			return null;
	}
}

/** From here on the limiter is heard: it takes the punch out of what it holds back (dB). */
const TOO_MUCH = 3;

/**
 * By how much to lower the whole song when the limiter took `most` dB off its loudest moment: down to
 * where it is left with a decibel at most. null: it does no harm.
 */
export const reliefOf = (most: number): number | null =>
	most >= TOO_MUCH ? Math.ceil(most - 1) : null;

/**
 * dB as loud as it is to the ear, and how high a bar stands for it, straight lines in between. Where
 * the stems of a mix lie, a decibel is drawn largest.
 */
const BAR: readonly (readonly [db: number, at: number])[] = [
	[-60, 0.03],
	[-42, 0.14],
	[-32, 0.32],
	[-14, 0.88],
	[-6, 1]
];

function onBar(x: number, from: 0 | 1, to: 0 | 1): number {
	const next = Math.max(
		1,
		BAR.findIndex((s) => s[from] >= x)
	);
	const last = x >= BAR[BAR.length - 1][from] ? BAR.length - 1 : next;
	const [a, b] = [BAR[last - 1], BAR[last]];
	const share = Math.max(0, Math.min(1, (x - a[from]) / (b[from] - a[from])));
	return a[to] + share * (b[to] - a[to]);
}

/** 0..1, never quite nothing: there is a sound. */
export const barHeight = (db: number): number => onBar(db, 0, 1);
/** The level a bar of that height stands for. */
export const barLevel = (height: number): number => onBar(height, 1, 0);
