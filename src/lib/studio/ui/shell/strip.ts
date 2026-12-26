// Where the sections stand in the song strip, in px, and what lies under the pointer. Wide as the
// song goes, but none so narrow that it can't be pressed: so a beat is not everywhere equally wide,
// and all goes by the sections' own places.

export interface Block {
	left: number;
	width: number;
	/** Quarter notes from the song's start. */
	from: number;
	to: number;
}

export interface StripPlan {
	blocks: Block[];
	/** What they take: more than there is when they are many. */
	width: number;
}

/** Px between two sections, and what each has at least. */
export const GAP = 2;
export const LEAST = 30;

/** Sections of these lengths over `width` px. `starts` has the end of the last one, too. */
export function planStrip(starts: readonly number[], width: number): StripPlan {
	const beats = starts.slice(1).map((end, i) => end - starts[i]);
	if (!beats.length) return { blocks: [], width: Math.max(0, width) };
	const room = Math.max(width - GAP * (beats.length - 1), LEAST * beats.length);
	// those that would be too narrow get their least, and the others share what is left
	const narrow = new Set<number>();
	let share = 0;
	for (;;) {
		const rest = beats.reduce((sum, b, i) => (narrow.has(i) ? sum : sum + b), 0);
		share = rest > 0 ? (room - narrow.size * LEAST) / rest : 0;
		const more = beats.flatMap((b, i) => (!narrow.has(i) && b * share < LEAST - 1e-6 ? [i] : []));
		if (!more.length) break;
		for (const i of more) narrow.add(i);
	}
	let left = 0;
	const blocks = beats.map((b, i): Block => {
		const block = {
			left,
			width: narrow.has(i) ? LEAST : b * share,
			from: starts[i],
			to: starts[i + 1]
		};
		left += block.width + GAP;
		return block;
	});
	return { blocks, width: left - GAP };
}

/** Where a beat is drawn; past the end at the end. */
export function xOfBeat({ blocks }: StripPlan, beat: number): number {
	const b = blocks.find((block) => beat < block.to) ?? blocks.at(-1);
	if (!b) return 0;
	const part = Math.max(0, Math.min(1, (beat - b.from) / (b.to - b.from)));
	return b.left + part * b.width;
}

/** The section at a place, the nearest one outside them; -1: there is none. */
export function blockAt({ blocks }: StripPlan, x: number): number {
	const i = blocks.findIndex((b) => x < b.left + b.width + GAP / 2);
	return i < 0 ? blocks.length - 1 : i;
}

export function beatAtX(plan: StripPlan, x: number): number {
	const b = plan.blocks[blockAt(plan, x)];
	if (!b) return 0;
	const part = Math.max(0, Math.min(1, (x - b.left) / b.width));
	return b.from + part * (b.to - b.from);
}

/** The index a section gets that is let go of with its middle at `x` (edits.moveSection). */
export function dropIndex({ blocks }: StripPlan, moving: number, x: number): number {
	return blocks.filter((b, i) => i !== moving && b.left + b.width / 2 < x).length;
}

/** Where the line stands that shows it: between the sections it would go between. */
export function dropX({ blocks }: StripPlan, moving: number, to: number): number {
	const others = blocks.filter((_, i) => i !== moving);
	const next = others[to];
	const last = others.at(-1);
	if (next) return next.left - GAP / 2;
	return last ? last.left + last.width : 0;
}

/** How much of each section is lit when `value` (0..1) of a job over some of them is done. */
export function shareOf(blocks: readonly Pick<Block, 'from' | 'to'>[], value: number): number[] {
	const all = blocks.reduce((sum, b) => sum + b.to - b.from, 0);
	let left = Math.max(0, Math.min(1, value)) * all;
	return blocks.map((b) => {
		const own = b.to - b.from;
		const lit = own > 0 ? Math.min(1, left / own) : 0;
		left = Math.max(0, left - own);
		return lit;
	});
}
