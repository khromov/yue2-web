// Where something that floats goes: beside what it belongs to, inside the window.

export interface Box {
	left: number;
	top: number;
	width: number;
	height: number;
}
export type Side = 'top' | 'bottom' | 'left' | 'right';
/** Which edges line up. */
export type Align = 'start' | 'center' | 'end';

const OPPOSITE: Record<Side, Side> = {
	top: 'bottom',
	bottom: 'top',
	left: 'right',
	right: 'left'
};

/**
 * The left and top for something of `size` at a side of `anchor`: the other side when there is
 * more room, moved along the edge to stay in the window. `room`: how high (above, below) or wide it
 * may be there.
 */
export function placeBeside(
	anchor: Box,
	size: { width: number; height: number },
	view: { width: number; height: number },
	{
		side = 'bottom',
		align = 'start',
		gap = 6,
		margin = 8
	}: { side?: Side; align?: Align; gap?: number; margin?: number } = {}
): { left: number; top: number; side: Side; room: number } {
	const roomAt: Record<Side, number> = {
		top: anchor.top - gap - margin,
		bottom: view.height - (anchor.top + anchor.height) - gap - margin,
		left: anchor.left - gap - margin,
		right: view.width - (anchor.left + anchor.width) - gap - margin
	};
	const upright = side === 'top' || side === 'bottom';
	const needs = upright ? size.height : size.width;
	const other = OPPOSITE[side];
	const at = roomAt[side] < needs && roomAt[other] > roomAt[side] ? other : side;

	const along = (start: number, length: number, own: number, limit: number) => {
		const wanted =
			align === 'start'
				? start
				: align === 'end'
					? start + length - own
					: start + (length - own) / 2;
		return Math.max(margin, Math.min(limit - margin - own, wanted));
	};
	const left = upright
		? along(anchor.left, anchor.width, size.width, view.width)
		: at === 'left'
			? anchor.left - gap - size.width
			: anchor.left + anchor.width + gap;
	const top = upright
		? at === 'top'
			? anchor.top - gap - Math.min(size.height, Math.max(0, roomAt.top))
			: anchor.top + anchor.height + gap
		: along(anchor.top, anchor.height, size.height, view.height);
	return { left, top, side: at, room: Math.max(0, roomAt[at]) };
}
