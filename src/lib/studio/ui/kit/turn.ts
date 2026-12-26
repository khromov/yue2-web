// A round control: where its pointer stands and the arc that is lit.

/** Degrees either side of straight up. */
const REACH = 135;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export interface Range {
	min: number;
	max: number;
	step: number;
}

/** Degrees from straight up, clockwise. */
export function angleOf(value: number, { min, max }: Range): number {
	return ((clamp(value, min, max) - min) / (max - min)) * 2 * REACH - REACH;
}

export function onStep(value: number, { min, max, step }: Range): number {
	const digits = Math.max(0, Math.ceil(-Math.log10(step)));
	return (
		Number(clamp(min + Math.round((value - min) / step) * step, min, max).toFixed(digits)) || 0
	);
}

/** A point on a circle around (0, 0), as SVG writes it. */
export function onCircle(angle: number, radius: number): string {
	const a = (angle * Math.PI) / 180;
	return `${(radius * Math.sin(a)).toFixed(2)} ${(-radius * Math.cos(a)).toFixed(2)}`;
}

/** The arc from one angle to another, for a path; '' when they are the same. */
export function arcPath(from: number, to: number, radius: number): string {
	const [a, b] = from < to ? [from, to] : [to, from];
	if (b - a < 0.5) return '';
	return `M${onCircle(a, radius)}A${radius} ${radius} 0 ${b - a > 180 ? 1 : 0} 1 ${onCircle(b, radius)}`;
}

/** The whole way round. */
export const fullArc = (radius: number) => arcPath(-REACH, REACH, radius);

/** The value a key leads to; null for a key that isn't the control's. */
export function valueAfterKey(
	value: number,
	key: string,
	fine: boolean,
	rest: number,
	range: Range
): number | null {
	const step = fine ? range.step : Math.max(range.step, (range.max - range.min) / 20);
	const to = (v: number) => onStep(v, range);
	switch (key) {
		case 'ArrowUp':
		case 'ArrowRight':
			return to(value + step);
		case 'ArrowDown':
		case 'ArrowLeft':
			return to(value - step);
		case 'PageUp':
			return to(value + step * 5);
		case 'PageDown':
			return to(value - step * 5);
		case 'Home':
			return range.min;
		case 'End':
			return range.max;
		case 'Delete':
		case 'Backspace':
			return rest;
		default:
			return null;
	}
}
