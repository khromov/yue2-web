// The wheel and the trackpad over the timeline: along the song, up and down through the lanes, and
// with Ctrl or ⌘ (a pinch is sent as that) closer and further away.

import type { Attachment } from 'svelte/attachments';
import { stemsView } from './stems-view.svelte';
import { wheelPixels, wheelZoom } from './time-view';

/** `scrolls`: whether the lanes are more than fit, so that up and down is theirs. */
export function turns(scrolls: () => boolean): Attachment<HTMLElement> {
	return (node) => {
		const xOf = (e: MouseEvent) =>
			e.clientX - node.getBoundingClientRect().right + stemsView.time.width;

		function wheel(e: WheelEvent) {
			const [dx, dy] = [e.deltaX, e.deltaY].map((d) =>
				wheelPixels(d, e.deltaMode, stemsView.time.width)
			);
			if (e.ctrlKey || e.metaKey) {
				e.preventDefault();
				stemsView.zoom(wheelZoom(dy), xOf(e));
				return;
			}
			const along = e.shiftKey && !dx ? dy : dx;
			if (along && Math.abs(along) >= Math.abs(e.shiftKey ? 0 : dy)) {
				// or the browser goes back a page
				e.preventDefault();
				stemsView.pan(along);
			} else if (dy && !scrolls()) {
				e.preventDefault();
				stemsView.pan(dy);
			}
		}

		/** Safari's own events for a pinch: `scale` since it began. */
		let scale = 1;
		const begin = (e: Event) => {
			e.preventDefault();
			scale = 1;
		};
		const pinch = (event: Event) => {
			const e = event as MouseEvent & { scale: number };
			e.preventDefault();
			stemsView.zoom(e.scale / scale, xOf(e));
			scale = e.scale;
		};

		node.addEventListener('wheel', wheel, { passive: false });
		node.addEventListener('gesturestart', begin);
		node.addEventListener('gesturechange', pinch);
		return () => {
			node.removeEventListener('wheel', wheel);
			node.removeEventListener('gesturestart', begin);
			node.removeEventListener('gesturechange', pinch);
		};
	};
}
