// Runs once for every drawn frame while something moves, and not otherwise.

export class Frames {
	private running = false;

	/** `isMoving`: whether there is something new to tell; `tell` runs in each frame. */
	constructor(
		private readonly isMoving: () => boolean,
		private readonly tell: () => void
	) {}

	/** Something begins to move, or has just stopped or jumped: once at least. */
	wake() {
		if (typeof requestAnimationFrame === 'undefined') return this.tell();
		if (this.running) return;
		this.running = true;
		requestAnimationFrame(this.frame);
	}

	private readonly frame = () => {
		this.tell();
		this.running = this.isMoving();
		if (this.running) requestAnimationFrame(this.frame);
	};
}
