// Turning and pushing with a pointer: the pointer is held by the control until it is let go, moves
// are told from presses, and Shift makes them fine.

import type { Attachment } from 'svelte/attachments';

/** Less than this is a press that shook, not a drag (px). */
const SLACK = 3;
/** How much of a move counts with Shift held. */
const FINE = 0.12;

export interface DragHandlers {
	/** false: not this press. */
	start(e: PointerEvent): boolean | void;
	/** By how much since the last call, less with Shift held (px; down and right are positive). */
	move(dx: number, dy: number, e: PointerEvent): void;
	/** `moved`: it was a drag; otherwise a press in place. */
	end(moved: boolean, e: PointerEvent): void;
}

/** `handlers` is read at every press: it may close over what changes. */
export function dragged(handlers: () => DragHandlers | null): Attachment<HTMLElement | SVGElement> {
	return (node) => {
		let held: { id: number; x: number; y: number; moved: boolean; on: DragHandlers } | null = null;

		const down = (event: Event) => {
			const e = event as PointerEvent;
			if (held || e.button !== 0) return;
			const on = handlers();
			if (!on || on.start(e) === false) return;
			held = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, on };
			node.setPointerCapture(e.pointerId);
		};
		const move = (event: Event) => {
			const e = event as PointerEvent;
			if (held?.id !== e.pointerId) return;
			const [dx, dy] = [e.clientX - held.x, e.clientY - held.y];
			if (!held.moved && Math.hypot(dx, dy) < SLACK) return;
			held.moved = true;
			[held.x, held.y] = [e.clientX, e.clientY];
			const by = e.shiftKey ? FINE : 1;
			held.on.move(dx * by, dy * by, e);
		};
		const up = (event: Event) => {
			const e = event as PointerEvent;
			if (held?.id !== e.pointerId) return;
			const { on, moved } = held;
			held = null;
			on.end(moved, e);
		};

		node.addEventListener('pointerdown', down);
		node.addEventListener('pointermove', move);
		node.addEventListener('pointerup', up);
		node.addEventListener('pointercancel', up);
		return () => {
			node.removeEventListener('pointerdown', down);
			node.removeEventListener('pointermove', move);
			node.removeEventListener('pointerup', up);
			node.removeEventListener('pointercancel', up);
		};
	};
}
