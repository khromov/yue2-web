// How the picture gets from one step to the next: every shape in it has a place, a size and a colour,
// and moves there from wherever it is, so a step can be left halfway and nothing jumps. Numbers only:
// what the shapes are is in figures.ts, and Picture.svelte draws them.

/** x and y of the centre, width, height, radius of the corners, red, green, blue (0..255), opacity. */
export const STRIDE = 9;

/** Where every shape stands. */
export type Pose = Float32Array;

/**
 * When a shape sets off, ms after its move began, and how long it is on its way; null: it takes no part.
 * `x` is where it is going.
 */
export type When = (shape: number, x: number) => readonly [late: number, ms: number] | null;

export interface Move {
	to: Pose;
	/** When it begins, ms after the step came. */
	at: number;
	when: When;
	/** At one speed all the way, as a playhead goes. */
	even?: boolean;
}

/** Everything, from left to right: all have set off within `spread` ms, over `width` from `left`. */
export const sweep =
	(ms: number, spread = 0, width = 960, left = 0): When =>
	(_, x) => [spread * Math.max(0, Math.min(1, (x - left) / width)), ms];

/** --ease-out of app.css, cubic-bezier(0.22, 1, 0.36, 1): words and shapes arrive together. */
export function easeOut(x: number): number {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	const bezier = (a: number, b: number, t: number) =>
		3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
	let [low, high] = [0, 1];
	for (let i = 0; i < 18; i++) {
		const mid = (low + high) / 2;
		if (bezier(0.22, 0.36, mid) < x) low = mid;
		else high = mid;
	}
	return bezier(1, 1, low);
}

/** The curve as a table: it is read for a thousand shapes in every frame. */
const EASED = Float32Array.from({ length: 513 }, (_, i) => easeOut(i / 512));

export class Motion {
	/** Everything as it stands now. */
	readonly now: Pose;
	private readonly from: Pose;
	private moves: readonly Move[] = [];
	/** For each move, when each shape sets off and arrives, ms; one that takes no part never does. */
	private times: Float32Array[] = [];
	/** The move each shape is on; -1: none yet. */
	private readonly on: Int8Array;
	private began = 0;
	private ends = 0;

	constructor(first: Pose) {
		this.now = first.slice();
		this.from = first.slice();
		this.on = new Int8Array(first.length / STRIDE);
	}

	/** From where everything is now, through each of these; of two that want a shape, the later one has it. */
	go(moves: readonly Move[], time: number) {
		this.moves = moves;
		this.began = time;
		this.ends = 0;
		this.on.fill(-1);
		this.times = moves.map(({ to, at, when }) => {
			const times = new Float32Array(2 * this.on.length).fill(Infinity);
			for (let s = 0; s < this.on.length; s++) {
				const its = when(s, to[s * STRIDE]);
				if (!its) continue;
				times[2 * s] = at + its[0];
				times[2 * s + 1] = at + its[0] + its[1];
				this.ends = Math.max(this.ends, times[2 * s + 1]);
			}
			return times;
		});
	}

	/** In this pose, at once. */
	stand(pose: Pose) {
		this.go([], 0);
		this.now.set(pose);
	}

	/** Puts everything where it is at this time; false: it has all arrived. */
	step(time: number): boolean {
		const since = time - this.began;
		const { moves, times, on, now, from } = this;
		for (let s = 0; s < on.length; s++) {
			for (let m = on[s] + 1; m < moves.length; m++) {
				const start = times[m][2 * s];
				if (since < start) continue;
				// it was on its way in the move before: that ends here, however long the last frame took
				this.place(s, start);
				from.set(now.subarray(s * STRIDE, (s + 1) * STRIDE), s * STRIDE);
				on[s] = m;
			}
			this.place(s, since);
		}
		return since < this.ends;
	}

	private place(shape: number, since: number) {
		const m = this.on[shape];
		if (m < 0) return;
		const { to, even } = this.moves[m];
		const [start, end] = [this.times[m][2 * shape], this.times[m][2 * shape + 1]];
		const part = end > start ? Math.max(0, Math.min(1, (since - start) / (end - start))) : 1;
		const eased = even ? part : EASED[Math.round(part * 512)];
		const { now, from } = this;
		for (let k = shape * STRIDE; k < (shape + 1) * STRIDE; k++)
			now[k] = eased === 1 ? to[k] : from[k] + (to[k] - from[k]) * eased;
	}
}
