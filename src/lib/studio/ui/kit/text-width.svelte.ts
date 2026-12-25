// How wide a text is drawn, in px, without drawing it. In the browser only; before that every text is 0
// wide, and fits.

import { createSubscriber } from 'svelte/reactivity';

let context: CanvasRenderingContext2D | null = null;
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- what is worked out once, not what is shown
const known = new Map<string, number>();

/** Asked in a template, it is asked again once the fonts have loaded: until then others stand in. */
const fontsLoad = createSubscriber((update) => {
	const again = () => {
		known.clear();
		update();
	};
	document.fonts.addEventListener('loadingdone', again);
	return () => document.fonts.removeEventListener('loadingdone', again);
});

/** `font` as in CSS, with its size in px: "600 12.16px Geist". */
export function textWidth(text: string, font: string): number {
	if (typeof document === 'undefined') return 0;
	fontsLoad();
	const key = `${font} ${text}`;
	let width = known.get(key);
	if (width === undefined) {
		context ??= document.createElement('canvas').getContext('2d');
		if (!context) return 0;
		context.font = font;
		width = context.measureText(text).width;
		known.set(key, width);
	}
	return width;
}
