// Where a level stands on a fader. The travel is spent where the ear needs it: the 12 dB below 0
// take half of it, the way down to silence is short.

/** At and below this a level is silence (model.ts Track.level). */
export const SILENCE = -60;

/** dB and the place on the way up, 0..1, in between straight lines. */
const STOPS: readonly (readonly [db: number, at: number])[] = [
	[SILENCE, 0],
	[-40, 0.12],
	[-24, 0.3],
	[-12, 0.5],
	[-6, 0.64],
	[0, 0.8],
	[6, 1]
];
export const TOP = 6;
/** The levels written beside a fader. */
export const MARKS: readonly number[] = [6, 0, -6, -12, -24, -40, SILENCE];

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

function between(
	x: number,
	from: (s: (typeof STOPS)[number]) => number,
	to: (s: (typeof STOPS)[number]) => number
): number {
	const above = STOPS.findIndex((s) => from(s) >= x);
	if (above <= 0) return to(STOPS[above < 0 ? STOPS.length - 1 : 0]);
	const [a, b] = [STOPS[above - 1], STOPS[above]];
	return to(a) + ((x - from(a)) / (from(b) - from(a))) * (to(b) - to(a));
}

/** 0 at the bottom, 1 at the top. */
export function faderPosition(db: number): number {
	return between(
		db,
		(s) => s[0],
		(s) => s[1]
	);
}

/** The level at a place, to a tenth of a dB. */
export function faderLevel(at: number): number {
	return round(
		between(
			clamp(at, 0, 1),
			(s) => s[1],
			(s) => s[0]
		)
	);
}

const round = (db: number) => Math.round(clamp(db, SILENCE, TOP) * 10) / 10 || 0;

/** Close to `rest` a drag holds on to it, unless it is a fine one. */
export function held(db: number, rest: number, within = 0.4): number {
	return Math.abs(db - rest) <= within ? rest : db;
}

/** The level a key leads to; null for a key that isn't the fader's. */
export function levelAfterKey(db: number, key: string, fine: boolean, rest: number): number | null {
	// down there a decibel is next to nothing
	const step = fine ? 0.1 : db > -24 ? 1 : db > -40 ? 2 : 4;
	switch (key) {
		case 'ArrowUp':
		case 'ArrowRight':
			return round(db + step);
		case 'ArrowDown':
		case 'ArrowLeft':
			return round(db - step);
		case 'PageUp':
			return round(db + 6);
		case 'PageDown':
			return round(db - 6);
		case 'End':
			return TOP;
		case 'Home':
			return SILENCE;
		case 'Delete':
		case 'Backspace':
			return rest;
		default:
			return null;
	}
}
