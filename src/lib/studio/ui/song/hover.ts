// A chord that is heard when the pointer rests on its key, or the focus does: after a short wait, so
// that crossing a row of keys is no noise.

import type { Attachment } from 'svelte/attachments';

const WAIT = 170;

/** `hear` is called once the pointer or the focus has stayed. */
export function heardOnHover(hear: () => void): Attachment<HTMLElement> {
	return (node) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const wait = () => {
			clearTimeout(timer);
			// before the first press on the page the browser lets no sound out, and would complain
			if (!navigator.userActivation || navigator.userActivation.hasBeenActive)
				timer = setTimeout(hear, WAIT);
		};
		const over = () => clearTimeout(timer);
		const enter = (e: PointerEvent) => {
			if (e.pointerType === 'mouse') wait();
		};
		const focus = () => {
			if (node.matches(':focus-visible')) wait();
		};
		node.addEventListener('pointerenter', enter);
		node.addEventListener('pointerleave', over);
		node.addEventListener('pointerdown', over);
		node.addEventListener('focus', focus);
		node.addEventListener('blur', over);
		return () => {
			over();
			node.removeEventListener('pointerenter', enter);
			node.removeEventListener('pointerleave', over);
			node.removeEventListener('pointerdown', over);
			node.removeEventListener('focus', focus);
			node.removeEventListener('blur', over);
		};
	};
}
